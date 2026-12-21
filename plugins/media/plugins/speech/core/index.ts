// The speech host's web-safe contract: the session wire, the engine and voice
// catalogues, and the text a voice can say.
export {
  SPEECH_PROTOCOL,
  SPEECH_SAMPLE_RATE,
  SPEECH_WS_PATH,
  SpeakClientMessageSchema,
  SpeakHostMessageSchema,
  SpeechErrorKindSchema,
  SpeechHostOpenSchema,
  SpeechOpenSchema,
  TranscribeClientMessageSchema,
  TranscribeHostMessageSchema,
} from "./protocol";
export type {
  SpeakClientMessage,
  SpeakHostMessage,
  SpeechErrorKind,
  SpeechHostOpen,
  SpeechOpen,
  TranscribeClientMessage,
  TranscribeHostMessage,
} from "./protocol";
export {
  PARAKEET_ENGINE,
  PARAKEET_MODEL_DEP_ID,
  PHONON_EN_ENGINE,
  PHONON_EN_MODEL_DEP_ID,
  SILERO_VAD_ENGINE,
  SILERO_VAD_MODEL_DEP_ID,
  SMART_TURN_ENGINE,
  SMART_TURN_MODEL_DEP_ID,
  SPEECH_ENGINES,
  SPEECH_PYTHON_DEP_ID,
  speakEngine,
  speechEngine,
  speechEngineDeps,
  turnEngine,
} from "./engines";
export type {
  SpeakEngine,
  SpeechCapability,
  SpeechEngine,
  TranscribeEngine,
  TurnEngine,
  VadEngine,
} from "./engines";
export {
  PHONON_EN_DEFAULT_VOICE,
  SPEECH_VOICES,
  speechVoice,
  speechVoicesFor,
  voiceEngine,
} from "./voices";
export type { SpeechVoice } from "./voices";
export { speechVoiceConfig } from "./voice-config";
export { speakableBreak, speakableSentences } from "./speakable";
export { SPEECH_PACES, speechPace, speechPaceLabel } from "./pace-config";
export type { SpeechPace } from "./pace-config";
export {
  FLOOR_RISE_DB_PER_S,
  NEW_VOICE_GATE,
  VOICE_OVER_FLOOR,
  VOICE_RMS_MIN,
  frameRms,
  gateFrame,
} from "./voice-gate";
export type { VoiceGate } from "./voice-gate";
// Where this plugin's pinned downloads come from (infra/deps' `download`).
export { huggingFaceModelsService } from "./download-service";
