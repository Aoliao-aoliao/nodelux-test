const APP_INSET_EVENT = "nodelux:app-inset-change";
export { APP_INSET_EVENT };
function availableWidth() {
  const t =
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--app-inset-right",
      ),
    ) || 0;
  return Math.max(0, window.innerWidth - t);
}
export { availableWidth };
