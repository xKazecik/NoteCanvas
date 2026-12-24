import { sceneCoordsToViewportCoords } from "@excalidraw/common";
import {
  getBoundTextElement,
  getElementBounds,
  isMarkdownFormatted,
  isTextElement,
} from "@excalidraw/element";
import clsx from "clsx";
import { useEffect, useLayoutEffect, useReducer, useRef } from "react";

import type { MarkdownFormat } from "@excalidraw/element";
import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  actionChangeTextFormat,
  getTextFormatTitle,
  TEXT_FORMATS,
} from "../actions/actionTextFormat";
import { getTextEditor } from "../hooks/useTextEditorFocus";
import { t } from "../i18n";

import "./TextFormatBar.scss";

import type App from "./App";

/** Space between the bar and the text that is being edited. */
const GAP = 12;
/** Space above a selected element, which has its rotation handle there. */
const GAP_SELECTED = 44;
/** Space kept to the edges of the editor. */
const MARGIN = 8;
/** Space kept for the toolbar and the buttons below it at the top. */
const MARGIN_TOP = 112;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/** The single selected element, if it is a text or has one inside. */
const getSelectedText = (app: App) => {
  const selected = app.scene.getSelectedElements(app.state);
  if (
    selected.length !== 1 ||
    selected[0].locked ||
    app.state.activeTool.type !== "selection"
  ) {
    return null;
  }
  const text = isTextElement(selected[0])
    ? selected[0]
    : getBoundTextElement(selected[0], app.scene.getNonDeletedElementsMap());
  return text ? { element: selected[0], text } : null;
};

/** Where the element is drawn in the window. */
const getElementRect = (element: NonDeletedExcalidrawElement, app: App) => {
  const [x1, y1, x2, y2] = getElementBounds(
    element,
    app.scene.getNonDeletedElementsMap(),
  );
  // all corners, as the view may be tilted
  const corners = [
    [x1, y1],
    [x2, y1],
    [x1, y2],
    [x2, y2],
  ].map(([sceneX, sceneY]) =>
    sceneCoordsToViewportCoords({ sceneX, sceneY }, app.state),
  );
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
};

/** Formatting buttons next to the text that is selected or being edited. */
export const TextFormatBar = ({ app }: { app: App }) => {
  const { state } = app;
  const barRef = useRef<HTMLDivElement>(null);
  const [, update] = useReducer((count: number) => count + 1, 0);

  const isEditing = !!state.editingTextElement;
  // the caret moves without the app knowing
  useEffect(() => {
    if (!isEditing) {
      return;
    }
    update();
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [isEditing]);

  const isHidden =
    state.viewModeEnabled ||
    state.presentationMode?.active ||
    state.contextMenu ||
    state.openDialog ||
    state.newElement ||
    state.resizingElement ||
    state.isRotating ||
    state.selectedElementsAreBeingDragged;
  const selected = isHidden || isEditing ? null : getSelectedText(app);
  const element = isHidden
    ? null
    : state.editingTextElement ?? selected?.element;
  const editor = isEditing ? getTextEditor() : null;

  // after every render, as the text and the view move
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || !element) {
      return;
    }
    const rect =
      editor?.getBoundingClientRect() ?? getElementRect(element, app);
    const above =
      rect.top -
      state.offsetTop -
      bar.offsetHeight -
      (isEditing ? GAP : GAP_SELECTED);
    // the link popup is above the element
    const fitsAbove = above >= MARGIN_TOP && !state.showHyperlinkPopup;
    const top = clamp(
      fitsAbove ? above : rect.bottom - state.offsetTop + GAP,
      MARGIN_TOP,
      state.height - bar.offsetHeight - MARGIN,
    );
    // from the left edge, so the bar stays in place as the text gets longer
    const left = clamp(
      rect.left - state.offsetLeft,
      MARGIN,
      state.width - bar.offsetWidth - MARGIN,
    );
    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;
  });

  if (!element) {
    return null;
  }

  const isActive = (format: MarkdownFormat) =>
    editor
      ? isMarkdownFormatted(
          editor.value,
          format,
          editor.selectionStart,
          editor.selectionEnd,
        )
      : !!selected && isMarkdownFormatted(selected.text.originalText, format);

  return (
    <div
      ref={barRef}
      className="TextFormatBar"
      role="toolbar"
      aria-label={t("labels.textFormat")}
      // keeps the focus and the selection in the text editor
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {TEXT_FORMATS.map(({ format, label, icon, shortcut }) => {
        const active = isActive(format);
        return (
          <button
            key={format}
            type="button"
            className={clsx("TextFormatBar__button", { active })}
            title={getTextFormatTitle(label, shortcut)}
            aria-label={t(label)}
            aria-pressed={active}
            onClick={() =>
              app.actionManager.executeAction(
                actionChangeTextFormat,
                "ui",
                format,
              )
            }
          >
            {icon}
          </button>
        );
      })}
    </div>
  );
};
