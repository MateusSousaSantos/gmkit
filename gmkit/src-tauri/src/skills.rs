//! The skill list (perícias) shared by every map in the maps folder (design/prepare.md, Skills).

use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

const SKILLS_FILE: &str = "skills.json";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillType {
    pub name: String,
    /// Background of its rows on a point's card, 0xRRGGBB.
    pub color: u32,
}

/// The list until the GM changes it.
fn defaults() -> Vec<SkillType> {
    [("Percepção", 0xa3cfa5), ("Medicina", 0xb0a8ca), ("Inspecionar", 0xddd097), ("Ocultismo", 0xcaa6c4)]
        .map(|(name, color)| SkillType { name: name.into(), color })
        .into()
}

pub fn read(root: &Path) -> Result<Vec<SkillType>, String> {
    match fs::read_to_string(root.join(SKILLS_FILE)) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{SKILLS_FILE}: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(defaults()),
        Err(e) => Err(format!("{SKILLS_FILE}: {e}")),
    }
}

/// Saves the list (names trimmed, unique and not empty) and returns it as saved.
pub fn write(root: &Path, mut skills: Vec<SkillType>) -> Result<Vec<SkillType>, String> {
    for i in 0..skills.len() {
        let name = skills[i].name.trim().to_owned();
        if name.is_empty() {
            return Err("a skill needs a name".into());
        }
        if skills[..i].iter().any(|s| s.name.to_lowercase() == name.to_lowercase()) {
            return Err(format!("{name} is already in the list"));
        }
        skills[i] = SkillType { name, color: skills[i].color & 0xffffff };
    }
    let text = serde_json::to_string_pretty(&skills).map_err(|e| e.to_string())?;
    // Through a temp file, so a crash can't leave half a list.
    let tmp = root.join(format!("{SKILLS_FILE}.tmp"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, root.join(SKILLS_FILE)).map_err(|e| e.to_string())?;
    Ok(skills)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_starts_with_defaults_and_is_saved() {
        let root = std::env::temp_dir().join("gmkit-test-skills");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let mut list = read(&root).unwrap();
        assert_eq!(list.len(), 4);
        list.push(SkillType { name: " História ".into(), color: 0xff123456 });
        let saved = write(&root, list.clone()).unwrap();
        assert_eq!(saved[4], SkillType { name: "História".into(), color: 0x123456 });
        assert_eq!(read(&root).unwrap(), saved);
        list.push(SkillType { name: "medicina".into(), color: 0 });
        assert!(write(&root, list).is_err(), "same name twice");
        assert_eq!(read(&root).unwrap(), saved, "a rejected list changes nothing");
        fs::write(root.join(SKILLS_FILE), "oops").unwrap();
        assert!(read(&root).is_err(), "a broken file is reported, not replaced");
    }
}
