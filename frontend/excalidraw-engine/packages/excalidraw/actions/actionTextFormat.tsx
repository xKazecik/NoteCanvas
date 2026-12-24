import { KEYS } from "@excalidraw/common";

import {
  CaptureUpdateAction,
  getBoundTextElement,
  isMarkdownFormatted,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
  toggleMarkdown,
  updateBoundElements,
} from "@excalidraw/element";

import type { MarkdownFormat } from "@excalidraw/element";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { ToolButton } from "../components/ToolButton";
import {
  BoldIcon,
  BulletListIcon,
  FontFamilyCodeIcon,
  Heading1Icon,
  Heading2Icon,
  ItalicIcon,
  StrikethroughIcon,
} from "../components/icons";
import { toggleTextEditorMarkdown } from "../hooks/useTextEditorFocus";
import { t } from "../i18n";
import { getTargetElements } from "../scene";
import { getShortcutKey } from "../shortcut";

import { changeProperty } from "./actionProperties";
import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

const getTargetTexts = (appState: AppState, app: AppClassProperties) => {
  const elementsMap = app.scene.getNonDeletedElementsMap();
  return getTargetElements(elementsMap, appState).flatMap((element) => {
    const text = isTextElement(element)
      ? element
      : getBoundTextElement(element, elementsMap);
    return text ? [text] : [];
  });
};

const toggleTextFormat = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  app: AppClassProperties,
  format: MarkdownFormat,
) => {
  if (appState.editingTextElement) {
    // the editor reports the changed text itself, as if it was typed
    toggleTextEditorMarkdown(format);
    return false;
  }

  const texts = getTargetTexts(appState, app);
  const remove = texts.every((text) =>
    isMarkdownFormatted(text.originalText, format),
  );

  const nextElements = changeProperty(
    elements,
    appState,
    (element) => {
      if (
        !isTextElement(element) ||
        isMarkdownFormatted(element.originalText, format) !== remove
      ) {
        return element;
      }
      const { text } = toggleMarkdown(element.originalText, format);
      const nextElement = newElementWith(element, { text, originalText: text });
      redrawTextBoundingBox(
        nextElement,
        app.scene.getContainerElement(element),
        app.scene,
      );
      return nextElement;
    },
    true,
  );

  texts.forEach((text) => updateBoundElements(text, app.scene));

  return {
    elements: nextElements,
    appState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  };
};

export const TEXT_FORMATS = [
  {
    format: "# ",
    label: "labels.heading",
    icon: Heading1Icon,
    shortcut: null,
  },
  {
    format: "## ",
    label: "labels.subheading",
    icon: Heading2Icon,
    shortcut: null,
  },
  {
    format: "**",
    label: "labels.bold",
    icon: BoldIcon,
    shortcut: "CtrlOrCmd+B",
  },
  {
    format: "*",
    label: "labels.italic",
    icon: ItalicIcon,
    shortcut: "CtrlOrCmd+I",
  },
  {
    format: "~~",
    label: "labels.strikethrough",
    icon: StrikethroughIcon,
    shortcut: null,
  },
  {
    format: "`",
    label: "labels.inlineCode",
    icon: FontFamilyCodeIcon,
    shortcut: null,
  },
  {
    format: "- ",
    label: "labels.bulletList",
    icon: BulletListIcon,
    shortcut: null,
  },
] as const;

export const getTextFormatTitle = (
  label: typeof TEXT_FORMATS[number]["label"],
  shortcut: string | null,
) => (shortcut ? `${t(label)} — ${getShortcutKey(shortcut)}` : t(label));

export const actionChangeTextFormat = register<MarkdownFormat>({
  name: "changeTextFormat",
  label: "labels.textFormat",
  trackEvent: false,
  perform: (elements, appState, format, app) =>
    format ? toggleTextFormat(elements, appState, app, format) : false,
  PanelComponent: ({ appState, updateData, app }) => {
    const texts = getTargetTexts(appState, app);
    return (
      <fieldset>
        <legend>{t("labels.textFormat")}</legend>
        <div className="buttonList">
          {TEXT_FORMATS.map(({ format, label, icon, shortcut }) => (
            <ToolButton
              key={format}
              type="button"
              icon={icon}
              title={getTextFormatTitle(label, shortcut)}
              aria-label={t(label)}
              selected={
                texts.length > 0 &&
                texts.every((text) =>
                  isMarkdownFormatted(text.originalText, format),
                )
              }
              onClick={() => updateData(format)}
            />
          ))}
        </div>
      </fieldset>
    );
  },
});

const isShortcut = (event: KeyboardEvent | React.KeyboardEvent, key: string) =>
  event[KEYS.CTRL_OR_CMD] &&
  !event.shiftKey &&
  !event.altKey &&
  event.key.toLowerCase() === key;

export const actionToggleBold = register({
  name: "toggleBold",
  label: "labels.bold",
  icon: BoldIcon,
  trackEvent: false,
  perform: (elements, appState, _, app) =>
    toggleTextFormat(elements, appState, app, "**"),
  keyTest: (event, appState, _, app) =>
    isShortcut(event, KEYS.B) && getTargetTexts(appState, app).length > 0,
});

export const actionToggleItalic = register({
  name: "toggleItalic",
  label: "labels.italic",
  icon: ItalicIcon,
  trackEvent: false,
  perform: (elements, appState, _, app) =>
    toggleTextFormat(elements, appState, app, "*"),
  keyTest: (event, appState, _, app) =>
    isShortcut(event, KEYS.I) && getTargetTexts(appState, app).length > 0,
});
