import { describe, expect, it } from "bun:test";
import {
  SPEECH_ENGINES,
  speechEngineDeps,
  SPEECH_PYTHON_DEP_ID,
} from "../core/engines";
import {
  PHONON_EN_DEFAULT_VOICE,
  SPEECH_VOICES,
  speechVoicesFor,
  voiceEngine,
} from "../core/voices";
import { speechVoiceConfig } from "../core/voice-config";
import { speechModelDeps, speechPythonDep } from ".";

describe("speech engines' dependencies", () => {
  it("every engine's model is a declared model dependency", () => {
    const declared = speechModelDeps.map((d) => d.id);
    for (const engine of SPEECH_ENGINES) {
      expect(declared).toContain(engine.model);
    }
  });

  it("every engine needs the shared Python env, then its model (and a transcribe engine its voice detector's)", () => {
    expect(speechPythonDep.id).toBe(SPEECH_PYTHON_DEP_ID);
    for (const engine of SPEECH_ENGINES) {
      expect(speechEngineDeps(engine)).toEqual(
        engine.capability === "transcribe"
          ? [SPEECH_PYTHON_DEP_ID, engine.model, engine.vad.model]
          : [SPEECH_PYTHON_DEP_ID, engine.model],
      );
    }
  });
});

describe("speech voices", () => {
  it("every voice's file is one its engine's model dependency downloads", () => {
    for (const voice of SPEECH_VOICES) {
      const engine = voiceEngine(voice);
      const dep = speechModelDeps.find((d) => d.id === engine.model);
      expect(dep?.source.files.map((f) => f.name)).toContain(voice.engineVoice);
    }
  });

  it("voice ids, labels and files are unique", () => {
    for (const key of ["id", "label", "engineVoice"] as const) {
      const values = SPEECH_VOICES.map((v) => v[key]);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  it("a model dependency downloads no voice file the catalogue does not name", () => {
    for (const dep of speechModelDeps) {
      const voiceFiles = dep.source.files
        .map((f) => f.name)
        .filter((name) => name.endsWith(".safetensors"))
        .filter((name) => name !== "model.safetensors");
      const named = SPEECH_VOICES.map((v) => v.engineVoice);
      for (const file of voiceFiles) expect(named).toContain(file);
    }
  });

  it("every voice file is sha256-pinned", () => {
    for (const dep of speechModelDeps) {
      for (const file of dep.source.files) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it("each voice's locale is a region of its language", () => {
    for (const voice of SPEECH_VOICES) {
      expect(voice.locale.split("-")[0]).toBe(voice.language);
    }
  });

  it("the English voices are both genders, so the speaking style can match either", () => {
    const genders = new Set(speechVoicesFor("en").map((v) => v.gender));
    expect(genders).toEqual(new Set(["female", "male"]));
  });
});

describe("the preferred-voice setting", () => {
  it("has one field per language the catalogue speaks, its options that language's voices, and the pace", () => {
    const languages = [...new Set(SPEECH_VOICES.map((v) => v.language))];
    expect(Object.keys(speechVoiceConfig.fields).sort()).toEqual(
      [...languages, "pace"].sort(),
    );
    expect(speechVoiceConfig.fields.pace.defaultValue).toBe("1");
    for (const language of languages) {
      const field = speechVoiceConfig.fields[language]!;
      expect(field.options.map((o) => o.value)).toEqual(
        speechVoicesFor(language).map((v) => v.id),
      );
    }
  });

  it("defaults English to the voice voice mode has always spoken in", () => {
    expect(speechVoiceConfig.fields.en!.defaultValue).toBe(
      PHONON_EN_DEFAULT_VOICE.id,
    );
  });
});
