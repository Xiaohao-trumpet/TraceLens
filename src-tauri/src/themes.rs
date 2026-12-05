use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemePayload {
    pub id: String,
    pub name: String,
    pub mode: String, // "light" | "dark"
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub swatches: Vec<String>,
    pub vars: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub file_path: String,
}

const README_CONTENT: &str = r##"# TraceLens Custom Themes

Drop any `.json` theme file into this folder (`~/.config/tracelens/themes/`) and TraceLens will load it automatically in the **Theme** picker.

See `catppuccin-latte.example.json` (rename without `.example` to activate) for the complete list of `--tl-*` CSS variables.

## Schema
```json
{
  "id": "my-custom-theme",
  "name": "My Custom Theme",
  "mode": "light",
  "description": "Short description",
  "swatches": ["#FAF9F5", "#FFFFFF", "#D97757", "#2E6B9E"],
  "vars": {
    "--tl-chrome": "#F2EFE9",
    "--tl-bg": "#FAF9F5",
    "--tl-surface": "#FFFFFF",
    "--tl-surface-subtle": "#F4F1EA",
    "--tl-elevated": "#EAE5DC",
    "--tl-input": "#FFFFFF",
    "--tl-glass": "rgba(250, 249, 245, 0.90)",
    "--tl-border": "rgba(31, 30, 29, 0.08)",
    "--tl-border-strong": "rgba(31, 30, 29, 0.16)",
    "--tl-text": "#3D3929",
    "--tl-text-bright": "#1F1E1D",
    "--tl-text-secondary": "#6F6B60",
    "--tl-muted": "#9A9589",
    "--tl-accent": "#D97757",
    "--tl-accent-fg": "#FFFFFF"
  }
}
```
"##;

const EXAMPLE_THEME_JSON: &str = r##"{
  "id": "catppuccin-latte",
  "name": "Catppuccin Latte",
  "mode": "light",
  "description": "Soothing pastel daylight theme (rename to catppuccin-latte.json to enable)",
  "swatches": ["#eff1f5", "#ffffff", "#8839ef", "#1e66f5"],
  "vars": {
    "--tl-chrome": "#e6e9ef",
    "--tl-bg": "#eff1f5",
    "--tl-surface": "#ffffff",
    "--tl-surface-subtle": "#e6e9ef",
    "--tl-elevated": "#dce0e8",
    "--tl-input": "#ffffff",
    "--tl-glass": "rgba(239, 241, 245, 0.90)",
    "--tl-border": "rgba(76, 79, 105, 0.10)",
    "--tl-border-strong": "rgba(76, 79, 105, 0.18)",
    "--tl-text": "#4c4f69",
    "--tl-text-bright": "#2c2e3e",
    "--tl-text-secondary": "#6c6f85",
    "--tl-muted": "#8c8fa1",
    "--tl-accent": "#8839ef",
    "--tl-accent-fg": "#ffffff",
    "--tl-role-user": "#1e66f5",
    "--tl-role-assistant": "#8839ef",
    "--tl-role-tool": "#179299",
    "--tl-role-system": "#6c6f85",
    "--tl-role-think": "#df8e1d",
    "--tl-role-reminder": "#fe640b",
    "--tl-success": "#40a02b",
    "--tl-warning": "#df8e1d",
    "--tl-danger": "#d20f39",
    "--tl-syn-key": "#d20f39",
    "--tl-syn-string": "#40a02b",
    "--tl-syn-number": "#fe640b",
    "--tl-syn-keyword": "#8839ef",
    "--tl-syn-comment": "#9ca0b0",
    "--tl-syn-func": "#1e66f5",
    "--tl-syn-type": "#df8e1d",
    "--tl-code-bg": "#e6e9ef"
  }
}
"##;

pub fn get_themes_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME environment variable not set".to_string())?;
    Ok(PathBuf::from(home)
        .join(".config")
        .join("tracelens")
        .join("themes"))
}

pub fn ensure_themes_dir_with_dir(dir: &Path) -> Result<(), String> {
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|e| format!("Failed to create themes dir: {e}"))?;
    }
    let readme = dir.join("README.md");
    if !readme.exists() {
        let _ = fs::write(&readme, README_CONTENT);
    }
    let example = dir.join("catppuccin-latte.example.json");
    if !example.exists() {
        let _ = fs::write(&example, EXAMPLE_THEME_JSON);
    }
    Ok(())
}

pub fn list_custom_themes_in_dir(dir: &Path) -> Result<Vec<CustomThemePayload>, String> {
    ensure_themes_dir_with_dir(dir)?;
    let mut themes = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read themes dir: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if !fname.ends_with(".json") || fname.ends_with(".example.json") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            if let Ok(mut parsed) = serde_json::from_str::<CustomThemePayload>(&content) {
                parsed.file_path = path.to_string_lossy().into_owned();
                themes.push(parsed);
            }
        }
    }
    themes.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(themes)
}

pub fn import_custom_theme_to_dir(
    source_path: &Path,
    dir: &Path,
) -> Result<CustomThemePayload, String> {
    ensure_themes_dir_with_dir(dir)?;
    let content = fs::read_to_string(source_path)
        .map_err(|e| format!("Failed to read theme file: {e}"))?;
    let mut parsed = serde_json::from_str::<CustomThemePayload>(&content)
        .map_err(|e| format!("Invalid theme JSON schema: {e}"))?;

    if parsed.id.trim().is_empty() || parsed.name.trim().is_empty() {
        return Err("Theme JSON must contain non-empty 'id' and 'name' fields".to_string());
    }
    if parsed.vars.is_empty() {
        return Err("Theme JSON must contain a non-empty 'vars' object".to_string());
    }

    let safe_name: String = parsed
        .id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let dest = dir.join(format!("{safe_name}.json"));
    fs::write(&dest, &content).map_err(|e| format!("Failed to copy theme file: {e}"))?;
    parsed.file_path = dest.to_string_lossy().into_owned();
    Ok(parsed)
}

pub fn list_custom_themes_cmd() -> Result<Vec<CustomThemePayload>, String> {
    let dir = get_themes_dir()?;
    list_custom_themes_in_dir(&dir)
}

pub fn import_custom_theme_cmd(source_path: String) -> Result<CustomThemePayload, String> {
    let dir = get_themes_dir()?;
    import_custom_theme_to_dir(Path::new(&source_path), &dir)
}

pub fn open_themes_folder_cmd() -> Result<String, String> {
    let dir = get_themes_dir()?;
    ensure_themes_dir_with_dir(&dir)?;
    let path_str = dir.to_string_lossy().into_owned();
    Command::new("open")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("Failed to open Finder: {e}"))?;
    Ok(path_str)
}
