const BOX_SELECTION_SUPPRESS_MS = 350;

let boxSelectionActive = false;
let lastBoxSelectionAt = 0;
let contextMenuNodeId: string | null = null;

export function markPromptContextMenuSelection(nodeId: string) {
  contextMenuNodeId = nodeId;
}

export function clearPromptContextMenuSelection(nodeId: string) {
  if (contextMenuNodeId === nodeId) contextMenuNodeId = null;
}

export function shouldSuppressPromptForContextMenu(nodeId: string) {
  return contextMenuNodeId === nodeId;
}

export function markBoxSelectionStart() {
  boxSelectionActive = true;
  lastBoxSelectionAt = Date.now();
}

export function markBoxSelectionEnd() {
  boxSelectionActive = false;
  lastBoxSelectionAt = Date.now();
}

export function clearBoxSelectionEditorSuppression() {
  boxSelectionActive = false;
  lastBoxSelectionAt = 0;
}

export function shouldSuppressEditorForBoxSelection() {
  return boxSelectionActive || Date.now() - lastBoxSelectionAt < BOX_SELECTION_SUPPRESS_MS;
}
