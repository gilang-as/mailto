//! Storage of .eml files through the S3 API (RustFS).

use std::time::Duration;

use anyhow::{Context, Result};
use aws_sdk_s3::{
    Client,
    config::{
        BehaviorVersion, Credentials, Region, RequestChecksumCalculation, ResponseChecksumValidation,
        timeout::TimeoutConfig,
    },
    error::DisplayErrorContext,
    primitives::ByteStream,
};

use crate::config::S3;

#[derive(Clone)]
pub struct Store {
    client: Client,
    bucket: String,
}

impl Store {
    pub fn new(c: &S3) -> Self {
        let config = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new(c.region.clone()))
            .endpoint_url(&c.endpoint)
            .force_path_style(true)
            .credentials_provider(Credentials::new(&c.access_key, &c.secret_key, None, None, "config"))
            .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
            .response_checksum_validation(ResponseChecksumValidation::WhenRequired)
            // Must be shorter than the 60-second limit in the Worker.
            .timeout_config(
                TimeoutConfig::builder()
                    .connect_timeout(Duration::from_secs(3))
                    .operation_timeout(Duration::from_secs(40))
                    .build(),
            )
            .build();
        Self { client: Client::from_conf(config), bucket: c.bucket.clone() }
    }

    pub async fn healthy(&self) -> bool {
        self.client.head_bucket().bucket(&self.bucket).send().await.is_ok()
    }

    pub async fn ensure_bucket(&self) -> Result<()> {
        if self.healthy().await {
            return Ok(());
        }
        self.client
            .create_bucket()
            .bucket(&self.bucket)
            .send()
            .await
            .map(|_| ())
            .map_err(|e| anyhow::anyhow!("{}", DisplayErrorContext(e)))
            .with_context(|| format!("bucket {} cannot be used yet", self.bucket))
    }

    pub async fn put(&self, key: &str, body: Vec<u8>) -> Result<()> {
        self.client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type("message/rfc822")
            .body(ByteStream::from(body))
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("S3 put: {}", DisplayErrorContext(e)))?;
        Ok(())
    }

    pub async fn get(&self, key: &str) -> Result<Vec<u8>> {
        let object = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("S3 get: {}", DisplayErrorContext(e)))?;
        Ok(object.body.collect().await?.into_bytes().to_vec())
    }
}
