use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentEnvelope {
    pub state_version: u32,
    pub saved_at: String,
    /// The front-end schema is intentionally lossless during migration. Rust
    /// validates and stores the complete document without stripping unknown
    /// feature fields introduced in later application phases.
    pub payload: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyllabusSeed {
    pub subjects: Vec<SubjectSeed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubjectSeed {
    pub code: String,
    pub name: String,
    pub short: String,
    pub accent: String,
    pub modules: Vec<ModuleSeed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleSeed {
    pub id: u32,
    pub name: String,
    pub chapters: Vec<ChapterSeed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChapterSeed {
    pub id: u32,
    pub name: String,
    pub exercises: Vec<ExerciseSeed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExerciseSeed {
    pub code: String,
    pub name: String,
    pub question_count: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyllabusSummary {
    pub subjects: usize,
    pub modules: usize,
    pub chapters: usize,
    pub questions: u32,
}

pub fn summarize_syllabus(seed: SyllabusSeed) -> SyllabusSummary {
    let modules = seed
        .subjects
        .iter()
        .map(|subject| subject.modules.len())
        .sum();
    let chapters = seed
        .subjects
        .iter()
        .flat_map(|subject| &subject.modules)
        .map(|module| module.chapters.len())
        .sum();
    let questions = seed
        .subjects
        .iter()
        .flat_map(|subject| &subject.modules)
        .flat_map(|module| &module.chapters)
        .flat_map(|chapter| &chapter.exercises)
        .map(|exercise| exercise.question_count)
        .sum();
    SyllabusSummary {
        subjects: seed.subjects.len(),
        modules,
        chapters,
        questions,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed() -> SyllabusSeed {
        SyllabusSeed {
            subjects: vec![
                SubjectSeed {
                    code: "P".into(),
                    name: "Physics".into(),
                    short: "Phy".into(),
                    accent: "#000".into(),
                    modules: vec![ModuleSeed {
                        id: 1,
                        name: "Mechanics".into(),
                        chapters: vec![ChapterSeed {
                            id: 1,
                            name: "Kinematics".into(),
                            exercises: vec![
                                ExerciseSeed { code: "I".into(), name: "In class".into(), question_count: 12 },
                                ExerciseSeed { code: "M".into(), name: "Module".into(), question_count: 8 },
                            ],
                        }],
                    }],
                },
                SubjectSeed {
                    code: "C".into(),
                    name: "Chemistry".into(),
                    short: "Chem".into(),
                    accent: "#111".into(),
                    modules: vec![],
                },
            ],
        }
    }

    #[test]
    fn summarizes_counts_across_every_subject() {
        let summary = summarize_syllabus(seed());
        assert_eq!(summary.subjects, 2);
        assert_eq!(summary.modules, 1);
        assert_eq!(summary.chapters, 1);
        assert_eq!(summary.questions, 20);
    }

    #[test]
    fn empty_syllabus_is_all_zeroes() {
        let summary = summarize_syllabus(SyllabusSeed { subjects: vec![] });
        assert_eq!(summary.subjects, 0);
        assert_eq!(summary.modules, 0);
        assert_eq!(summary.chapters, 0);
        assert_eq!(summary.questions, 0);
    }

    #[test]
    fn envelope_round_trip_keeps_unknown_payload_fields() {
        let raw = r#"{
            "stateVersion": 5,
            "savedAt": "2026-05-20T10:00:00Z",
            "payload": { "meta": { "name": "Grinder" }, "futureField": [1, 2, 3] }
        }"#;
        let envelope: DocumentEnvelope = serde_json::from_str(raw).unwrap();
        let encoded = serde_json::to_string(&envelope).unwrap();
        assert!(encoded.contains("futureField"));
        assert_eq!(envelope.state_version, 5);
        assert_eq!(envelope.payload["meta"]["name"], "Grinder");
    }
}
