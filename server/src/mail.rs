//! Parsing of .eml, used when receiving (summary) and when opening an email (full content).

use base64::{Engine, prelude::BASE64_STANDARD};
use mail_parser::{Message, MessageParser, MessagePart};
use serde::Serialize;

const SEARCH_BYTES: usize = 200_000;

#[derive(Default, Debug)]
pub struct Summary {
    pub from_name: String,
    pub from_addr: String,
    pub subject: String,
    pub snippet: String,
    pub text: String,
    pub attachments: usize,
}

#[derive(Serialize)]
pub struct Content {
    pub from: Vec<String>,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub date: Option<String>,
    pub html: Option<String>,
    pub text: String,
    pub attachments: Vec<AttachmentInfo>,
    /// The original headers from the top, for the details page.
    pub headers: Vec<(String, String)>,
}

#[derive(Serialize)]
pub struct AttachmentInfo {
    pub index: usize,
    pub name: String,
    pub mime: String,
    pub size: usize,
    pub dangerous: bool,
    /// An image that is already shown inside the email body.
    pub inline: bool,
}

pub fn summarize(raw: &[u8]) -> Summary {
    let Some(m) = MessageParser::new().parse(raw) else {
        return Summary::default();
    };
    let sender = m.from().and_then(|a| a.first());
    let mut text = plain_text(&m);
    text.truncate(text.floor_char_boundary(SEARCH_BYTES));
    let snippet = text.split_whitespace().take(40).collect::<Vec<_>>().join(" ").chars().take(200).collect();
    Summary {
        from_name: sender.and_then(|s| s.name()).unwrap_or_default().to_owned(),
        from_addr: sender.and_then(|s| s.address()).unwrap_or_default().to_owned(),
        subject: m.subject().unwrap_or_default().to_owned(),
        snippet,
        text,
        attachments: m.attachments().len(),
    }
}

pub fn content(raw: &[u8]) -> Content {
    let Some(m) = MessageParser::new().parse(raw) else {
        return Content {
            from: vec![],
            to: vec![],
            cc: vec![],
            date: None,
            html: None,
            text: String::from_utf8_lossy(raw).into_owned(),
            attachments: vec![],
            headers: vec![],
        };
    };
    let addresses = |list: Option<mail_parser::AddressList<'_>>| -> Vec<String> {
        list.map(|l| {
            l.mailboxes()
                .map(|a| match (a.name(), a.address()) {
                    (Some(n), Some(e)) => format!("{n} <{e}>"),
                    (n, e) => e.or(n).unwrap_or_default().to_owned(),
                })
                .collect()
        })
        .unwrap_or_default()
    };
    let html = m.html_bodies().collect::<Vec<_>>().join("\n");
    let has_html = m.html_body().any(|p| p.is_content_type("text", "html"));
    Content {
        from: addresses(m.from()),
        to: addresses(m.to()),
        cc: addresses(m.cc()),
        date: m.date().filter(|d| d.is_valid()).map(|d| d.to_rfc3339()),
        html: has_html.then(|| inline_images(&m, html.clone())),
        text: plain_text(&m),
        attachments: m
            .attachments()
            .enumerate()
            .map(|(index, p)| {
                let name = name(&p, index);
                let dangerous = crate::spam::is_dangerous(&name);
                let mime = mime(&p);
                let inline = is_image(&mime) && needle(&p).is_some_and(|cid| html.contains(&cid));
                AttachmentInfo { index, name, mime, size: p.decoded_len(), dangerous, inline }
            })
            .collect(),
        headers: crate::spam::headers(raw),
    }
}

pub fn attachment(raw: &[u8], index: usize) -> Option<(String, Vec<u8>)> {
    let m = MessageParser::new().parse(raw)?;
    let part = m.attachments().nth(index)?;
    Some((name(&part, index), part.decoded().into_owned()))
}

fn plain_text(m: &Message<'_>) -> String {
    m.text_bodies().collect::<Vec<_>>().join("\n")
}

fn name(part: &MessagePart<'_>, index: usize) -> String {
    part.attachment_name().map(str::to_owned).unwrap_or_else(|| {
        if part.is_message() { format!("email-{}.eml", index + 1) } else { format!("lampiran-{}", index + 1) }
    })
}

fn mime(part: &MessagePart<'_>) -> String {
    part.content_type()
        .map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream")))
        .unwrap_or_else(|| "application/octet-stream".into())
}

fn is_image(mime: &str) -> bool {
    ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"].iter().any(|i| mime.eq_ignore_ascii_case(i))
}

/// How the HTML refers to this part.
fn needle(part: &MessagePart<'_>) -> Option<String> {
    let cid = part.content_id()?.trim_matches(['<', '>']);
    (!cid.is_empty()).then(|| format!("cid:{cid}"))
}

/// `cid:` images are inside the email itself, so they are embedded as data URIs.
fn inline_images(m: &Message<'_>, mut html: String) -> String {
    for part in m.parts() {
        let mime = mime(&part).to_ascii_lowercase();
        if let Some(needle) = needle(&part).filter(|n| is_image(&mime) && html.contains(n)) {
            html = html.replace(&needle, &format!("data:{mime};base64,{}", BASE64_STANDARD.encode(part.decoded())));
        }
    }
    html
}

#[cfg(test)]
pub const SAMPLE: &str = "From: =?utf-8?q?Budi_Sant=C3=B3so?= <budi@outside.com>\r\nTo: public@outside.com\r\nSubject: December invoice\r\nDate: Tue, 29 Dec 2026 10:00:00 +0700\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"m\"\r\n\r\n--m\r\nContent-Type: multipart/related; boundary=\"r\"\r\n\r\n--r\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hello customers</p><img src=\"cid:logo@x\">\r\n--r\r\nContent-Type: image/png\r\nContent-ID: <logo@x>\r\nContent-Disposition: inline\r\nContent-Transfer-Encoding: base64\r\n\r\nAAEC\r\n--r--\r\n--m\r\nContent-Type: application/pdf; name=\"invoice.pdf\"\r\nContent-Disposition: attachment; filename=\"invoice.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--m--\r\n";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_message() {
        let s = summarize(SAMPLE.as_bytes());
        assert_eq!((s.from_name.as_str(), s.from_addr.as_str()), ("Budi Santóso", "budi@outside.com"));
        assert_eq!(s.subject, "December invoice");
        assert!(s.snippet.contains("Hello customers"), "{s:?}");

        let c = content(SAMPLE.as_bytes());
        assert!(c.html.unwrap().contains("data:image/png;base64,AAEC"));
        let pdf = c.attachments.iter().find(|a| a.name == "invoice.pdf").unwrap();
        assert_eq!(pdf.mime, "application/pdf");
        assert_eq!(c.attachments.iter().map(|a| a.inline).collect::<Vec<_>>(), [true, false]);
        assert_eq!(attachment(SAMPLE.as_bytes(), pdf.index).unwrap().1, b"%PDF");
    }

    #[test]
    fn lists_invites_and_headers() {
        let raw = "Received: from a by b;\r\n Tue, 29 Dec 2026 10:00:00 +0700\r\nFrom: a@outside.com\r\nContent-Type: multipart/alternative; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nInvitation\r\n--x\r\nContent-Type: text/html\r\n\r\n<p>Invitation</p>\r\n--x\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\nBEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n--x--\r\n";
        let c = content(raw.as_bytes());
        assert_eq!(c.headers[0], ("Received".into(), "from a by b; Tue, 29 Dec 2026 10:00:00 +0700".into()));
        assert_eq!(c.attachments.iter().map(|a| a.mime.as_str()).collect::<Vec<_>>(), ["text/calendar"]);
    }

    #[test]
    fn survives_garbage() {
        for raw in [&b""[..], b"\0\xff\xfe", b"Content-Type: multipart/mixed; boundary=x\r\n\r\n--x"] {
            summarize(raw);
            content(raw);
        }
    }
}
