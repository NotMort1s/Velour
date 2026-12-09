use std::{ffi::OsString, path::PathBuf};

#[derive(Default)]
pub(crate) struct LaunchOptions {
    pub profile: Option<PathBuf>,
    pub url: Option<String>,
    pub destination: Option<PathBuf>,
}

impl LaunchOptions {
    pub fn parse(input: impl IntoIterator<Item = OsString>) -> Self {
        let mut options = Self::default();
        let mut args = input.into_iter().peekable();
        while let Some(arg) = args.next() {
            let Some(text) = arg.to_str() else { continue };
            if text == "--" { break }
            let (flag, inline) = text.split_once('=').map_or((text, None), |(flag, value)| (flag, Some(value)));
            if !matches!(flag, "--preview-profile" | "--url" | "--initial-url" | "-o" | "--output") {
                if let Some(path) = text.strip_prefix("-o").filter(|path| !path.is_empty()) {
                    options.destination = std::path::absolute(path).ok();
                }
                continue;
            }
            let value = inline.map(OsString::from).or_else(|| {
                let next = args.peek()?;
                if next.to_string_lossy().starts_with('-') { return None }
                args.next()
            });
            match flag {
                "--preview-profile" => {
                    options.profile = Some(value.and_then(|path| std::path::absolute(path).ok()).unwrap_or_default());
                }
                "--url" | "--initial-url" => {
                    options.url = value.and_then(|url| Self::draft_url(url.to_str()?));
                }
                _ => options.destination = value.and_then(|path| std::path::absolute(path).ok()),
            }
        }
        options
    }

    fn draft_url(value: &str) -> Option<String> {
        (value.len() <= 2048 && (value.starts_with("https://") || value.starts_with("http://"))
            && !value.contains(char::is_whitespace) && !value.contains(char::is_control))
            .then(|| value.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_review_only_arguments_in_any_order() {
        let url = "https://hanime1.me/watch?v=42&ref=test";
        let options = LaunchOptions::parse(["--url", url, "--preview-profile", "qa", "--output=Some folder"]
            .into_iter().map(OsString::from));
        assert_eq!(options.url.as_deref(), Some(url));
        assert!(options.profile.unwrap().ends_with("qa"));
        assert!(options.destination.unwrap().ends_with("Some folder"));
    }

    #[test]
    fn leaves_the_next_option_available_after_missing_or_invalid_url() {
        let options = LaunchOptions::parse(["--initial-url", "--output", "out", "--url=file:///private"]
            .into_iter().map(OsString::from));
        assert!(options.url.is_none());
        assert!(options.destination.unwrap().ends_with("out"));
    }
}
