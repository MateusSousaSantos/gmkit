//! The perícias of the system and the GM's own, shared by every map in the maps folder (design/prepare.md, Skills).

use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

const SKILLS_FILE: &str = "skills.json";

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Attribute {
    #[serde(rename = "Físico")]
    Fisico,
    /// What a new Aptidão uses, and so any perícia the GM adds.
    #[default]
    Mente,
    #[serde(rename = "Emoção")]
    Emocao,
}
use Attribute::*;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillType {
    pub name: String,
    /// Background of its rows on a point's card, 0xRRGGBB.
    pub color: u32,
    /// Rolled together with the perícia.
    #[serde(default)]
    pub attribute: Attribute,
    /// Added by the GM: can be removed.
    #[serde(default)]
    pub custom: bool,
}

/// The system's list, always there; the GM may only change its colors.
const SYSTEM: [(&str, Attribute, u32); 25] = [
    ("Acrobacia", Fisico, 0xf0b89a),
    ("Atletismo", Fisico, 0xe3a07f),
    ("Crime", Fisico, 0xb9b0a2),
    ("Furtividade", Fisico, 0x9fabb8),
    ("Luta", Fisico, 0xe39a94),
    ("Pontaria", Fisico, 0xd8b48a),
    ("Vigor", Fisico, 0xc9a08c),
    ("Aptidão (Artes)", Mente, 0xe8b7d4),
    ("Aptidão (Atualidades)", Mente, 0xf2cf8f),
    ("Aptidão (Burocracia)", Mente, 0xcfc7b2),
    ("Aptidão (Exatas)", Mente, 0x9fc4ea),
    ("Aptidão (Humanas)", Mente, 0xe0c2a0),
    ("Aptidão (Tática)", Mente, 0xb5bd8a),
    ("Inspecionar", Mente, 0xddd097),
    ("Máquinas", Mente, 0xa9b9c4),
    ("Medicina", Mente, 0xb0a8ca),
    ("Ocultismo", Mente, 0xcaa6c4),
    ("Percepção", Mente, 0xa3cfa5),
    ("Sobrevivência", Mente, 0xb7d08a),
    ("Tecnologia", Mente, 0x8fd0d0),
    ("Carisma", Emocao, 0xf5c0b8),
    ("Disciplina", Emocao, 0xa8b4e4),
    ("Enganação", Emocao, 0xd6a0b4),
    ("Intimidar", Emocao, 0xd98f8f),
    ("Intuição", Emocao, 0x9ed6bd),
];

fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// The system's perícias with the colors of `list`, then the GM's own in it.
fn with_system(list: Vec<SkillType>) -> Vec<SkillType> {
    let color = |name| list.iter().find(|s| same(&s.name, name)).map(|s| s.color);
    let system = SYSTEM.map(|(name, attribute, default)| SkillType { name: name.into(), color: color(name).unwrap_or(default), attribute, custom: false });
    let own = list.into_iter().filter(|s| !SYSTEM.iter().any(|(name, ..)| same(name, &s.name))).map(|s| SkillType { custom: true, ..s });
    system.into_iter().chain(own).collect()
}

pub fn read(root: &Path) -> Result<Vec<SkillType>, String> {
    match fs::read_to_string(root.join(SKILLS_FILE)) {
        Ok(text) => serde_json::from_str(&text).map(with_system).map_err(|e| format!("{SKILLS_FILE}: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(with_system(vec![])),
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
        if skills[..i].iter().any(|s| same(&s.name, &name)) {
            return Err(format!("{name} is already in the list"));
        }
        skills[i].name = name;
        skills[i].color &= 0xffffff;
    }
    let skills = with_system(skills);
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
    fn system_list_stays_and_own_skills_are_saved() {
        let root = std::env::temp_dir().join("gmkit-test-skills");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let mut list = read(&root).unwrap();
        assert_eq!(list.len(), SYSTEM.len());
        let own = |name: &str, color| SkillType { name: name.into(), color, attribute: Mente, custom: false };
        list.push(own(" História ", 0xff123456));
        list[0].color = 0x010203;
        list.remove(1);
        let saved = write(&root, list.clone()).unwrap();
        assert_eq!(saved.len(), SYSTEM.len() + 1, "a system skill can't be removed");
        assert_eq!(saved.last().unwrap(), &SkillType { custom: true, ..own("História", 0x123456) });
        assert_eq!(saved[0].color, 0x010203, "but recolored");
        assert_eq!(read(&root).unwrap(), saved);
        list.push(own("medicina", 0));
        assert!(write(&root, list).is_err(), "same name twice");
        assert_eq!(read(&root).unwrap(), saved, "a rejected list changes nothing");
        fs::write(root.join(SKILLS_FILE), "oops").unwrap();
        assert!(read(&root).is_err(), "a broken file is reported, not replaced");
    }
}
