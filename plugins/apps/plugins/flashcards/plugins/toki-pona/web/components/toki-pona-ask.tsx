import type { ReactElement } from "react";
import { speechSupport } from "@plugins/primitives/plugins/dom/plugins/speech-synthesis/web";
import { ControlSizeProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { sitelenPonaText } from "../../core";
import { declareNasinNanpa } from "../internal/font";
import "./toki-pona-ask.css";

const speakerIcon = symbol("volume-up");

/**
 * What a model wrote as Toki Pona, made drawable: only latin letters,
 * spaces and the marks the font draws (`,` is dropped by
 * `sitelenPonaText`). A capitalised word that is no Toki Pona name stays
 * latin letters, as the font draws it.
 */
const drawable = (text: string) =>
  text
    .replace(/[^A-Za-z ,.!?:]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * One row of an agent's reply (the prototype's `.gl`): the text in sitelen
 * pona, the words in italics with their English under them, and a
 * speaker button that reads the words aloud. `big`: the row stands alone (the
 * prototype's `.gl.big`, a glyph to look at).
 */
export function TokiPonaAskLine({
  text,
  gloss,
  big,
}: {
  text: string;
  gloss: string;
  big: boolean;
}): ReactElement {
  declareNasinNanpa();
  const toki = drawable(text);
  const speech = speechSupport();
  return (
    <div className="fc-tp-gl" data-big={big ? "" : undefined}>
      <span className="fc-tp-gl-glyph">{sitelenPonaText(toki)}</span>
      <span className="fc-tp-gl-words">
        <i>{text}</i>
        <small>{gloss}</small>
      </span>
      <ControlSizeProvider size="sm">
        <IconButton
          icon={speakerIcon}
          label="Listen"
          tooltip={
            speech.kind === "supported"
              ? undefined
              : "This browser cannot speak"
          }
          variant="secondary"
          className="rounded-full"
          disabled={speech.kind !== "supported"}
          onClick={() => {
            if (speech.kind !== "supported") return;
            speech.cancel();
            // Toki Pona's letters read as in Italian: an Italian voice says
            // the words close to how they sound.
            speech.speak(toki, { lang: "it-IT", rate: 0.85 });
          }}
        />
      </ControlSizeProvider>
    </div>
  );
}
