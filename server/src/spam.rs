//! Spam scoring from Cloudflare's checks and the content of the email.

use mail_parser::MessageParser;

pub const THRESHOLD: i64 = 5;
const VERIFIER: &str = "mx.cloudflare.net";

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Verdict {
    Pass,
    Fail,
    #[default]
    Unknown,
}

impl Verdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pass => "pass",
            Self::Fail => "fail",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Default)]
pub struct Report {
    pub score: i64,
    pub reasons: Vec<&'static str>,
    /// Whether the sender address is proven to be genuine.
    pub verified: Verdict,
    /// Cloudflare's score. Its scale is not documented, so it is only recorded.
    pub cf_score: Option<String>,
}

/// All headers in their order, with continuation lines joined.
pub fn headers(raw: &[u8]) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = vec![];
    for line in raw.split(|b| *b == b'\n') {
        let line = String::from_utf8_lossy(line);
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            break;
        }
        if line.starts_with([' ', '\t']) {
            if let Some((_, value)) = found.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
        } else if let Some((key, value)) = line.split_once(':') {
            found.push((key.trim().to_owned(), value.trim().to_owned()));
        }
    }
    found
}

/// The first header with that name. Cloudflare puts its headers at the very top, so fake headers
/// made by the sender are always below them.
fn first_header(raw: &[u8], name: &str) -> Option<String> {
    headers(raw).into_iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value)
}

/// Comments in parentheses can contain text from the sender, so they are dropped.
fn without_comments(value: &str) -> String {
    let mut depth = 0;
    value
        .chars()
        .filter(|c| match c {
            '(' => {
                depth += 1;
                false
            }
            ')' if depth > 0 => {
                depth -= 1;
                false
            }
            _ => depth == 0,
        })
        .collect()
}

pub fn is_dangerous(name: &str) -> bool {
    const EXTENSIONS: &[&str] = &[
        "exe", "scr", "com", "pif", "bat", "cmd", "msi", "msix", "js", "jse", "vbs", "vbe", "wsf", "wsh", "hta", "ps1",
        "jar", "lnk", "reg", "cpl", "dll", "iso", "img", "vhd", "apk", "dmg", "pkg", "docm", "xlsm", "pptm",
    ];
    name.trim_end_matches(['.', ' '])
        .rsplit_once('.')
        .is_some_and(|(_, ext)| EXTENSIONS.iter().any(|e| ext.eq_ignore_ascii_case(e)))
}

pub fn check(raw: &[u8]) -> Report {
    let mut report = Report { cf_score: first_header(raw, "x-cf-spamh-score"), ..Default::default() };
    let mut add = |score, reason| {
        report.score += score;
        report.reasons.push(reason);
    };

    let results = first_header(raw, "authentication-results").map(|v| without_comments(&v)).unwrap_or_default();
    let mut parts = results.split(';').map(str::trim);
    if parts.next().is_some_and(|id| id.eq_ignore_ascii_case(VERIFIER)) {
        let parts: Vec<_> = parts.collect();
        let method = |name: &'static str| parts.iter().filter_map(move |p| p.strip_prefix(name)?.split_whitespace().next());
        let passed = |name: &'static str| method(name).any(|r| r == "pass");
        let dmarc = method("dmarc=").next().unwrap_or("none");
        let authenticated = passed("spf=") || passed("dkim=");
        // Only DMARC proves the "From" address; SPF/DKIM can pass for another domain.
        report.verified = match dmarc {
            "pass" => Verdict::Pass,
            "fail" => Verdict::Fail,
            _ if !authenticated => Verdict::Fail,
            _ => Verdict::Unknown,
        };
        if dmarc == "fail" {
            add(3, "The sender address failed verification (DMARC)");
        }
        if !authenticated {
            add(2, "SPF and DKIM did not pass");
        }
    }

    if let Some(m) = MessageParser::new().parse(raw) {
        if m.parts().any(|p| p.attachment_name().is_some_and(is_dangerous)) {
            add(3, "Risky attachment");
        }
        if let Some(from) = m.from().and_then(|f| f.first()) {
            let domain = |a: &str| a.trim_matches(['<', '>', '"', '\'', ' ']).rsplit_once('@').map(|(_, d)| d.to_lowercase());
            let shown = from.name().unwrap_or_default().split_whitespace().find(|w| w.contains('@')).and_then(domain);
            if shown.is_some_and(|d| d.contains('.') && Some(d) != from.address().and_then(domain)) {
                add(3, "The sender name contains a different email address");
            }
        } else {
            add(1, "No sender address");
        }
        if m.message_id().is_none() || m.date().is_none() {
            add(1, "Incomplete email headers");
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mail(results: &str, from: &str, rest: &str) -> String {
        format!("Received: x\r\n{results}X-CF-SpamH-Score: 7\r\nFrom: {from}\r\nDate: Tue, 29 Dec 2026 10:00:00 +0700\r\nMessage-ID: <1@x>\r\n{rest}\r\n")
    }

    #[test]
    fn trusts_verified_sender() {
        let r = check(mail("Authentication-Results: mx.cloudflare.net; dkim=pass header.d=a.com;\r\n dmarc=pass header.from=a.com; spf=none (dmarc=fail) smtp.helo=x; spf=pass smtp.mailfrom=b@a.com\r\n", "A <b@a.com>", "\r\nhi").as_bytes());
        assert_eq!((r.score, r.verified, r.cf_score.as_deref()), (0, Verdict::Pass, Some("7")), "{r:?}");
    }

    #[test]
    fn flags_forged_sender() {
        // The sender's fake header is below Cloudflare's, and comments are not trusted either.
        let r = check(mail("Authentication-Results: mx.cloudflare.net; dkim=none; dmarc=fail header.from=bank.com; spf=softfail (x; dmarc=pass; spf=pass)\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass; spf=pass; dkim=pass\r\n", "Bank <cs@bank.com>", "\r\nhi").as_bytes());
        assert_eq!((r.score, r.verified), (5, Verdict::Fail), "{r:?}");
        assert!(r.score >= THRESHOLD);
    }

    #[test]
    fn forwarded_mail_stays_in_inbox() {
        let r = check(mail("Authentication-Results: mx.cloudflare.net; dkim=fail; dmarc=fail; spf=pass\r\n", "a@b.com", "\r\nhi").as_bytes());
        assert!(r.score < THRESHOLD, "{r:?}");
    }

    #[test]
    fn ignores_other_verifiers() {
        let r = check(mail("Authentication-Results: fake.com; dmarc=pass\r\n", "a@b.com", "\r\nhi").as_bytes());
        assert_eq!((r.score, r.verified), (0, Verdict::Unknown));
    }

    #[test]
    fn flags_content() {
        let r = check(mail("", "\"cs@bank.com\" <x@evil.net>", "Content-Type: application/zip; name=\"invoice.pdf.EXE\"\r\nContent-Disposition: attachment; filename=\"invoice.pdf.EXE\"\r\n\r\nx").as_bytes());
        assert_eq!(r.score, 6, "{r:?}");
        assert!(is_dangerous("a.js. ") && !is_dangerous("report.pdf") && !is_dangerous("exe"));
        check(b"");
    }
}
