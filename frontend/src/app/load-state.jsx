function initialLoad() {
  return {
    key: null,
    data: null,
    dataKey: null,
    loading: true,
    error: null,
  };
}
export { initialLoad };
function startLoad(n, key) {
  return {
    ...n,
    key,
    loading: true,
    error: null,
  };
}
export { startLoad };
function loadSucceeded(n, l, data) {
  if (n.key !== l) {
    return n;
  }
  return {
    key: l,
    data,
    dataKey: l,
    loading: false,
    error: null,
  };
}
export { loadSucceeded };
function loadFailed(n, l, error) {
  if (n.key !== l) {
    return n;
  }
  const a = n.dataKey === l;
  return {
    key: l,
    data: a ? n.data : null,
    dataKey: a ? l : null,
    loading: false,
    error,
  };
}
export { loadFailed };
function loadView(n, l) {
  if (n.data === null) {
    return {
      view: n.error ? "error" : "skeleton",
      note: null,
    };
  }
  const r = n.dataKey !== n.key;
  const note = n.loading
    ? r
      ? "loading"
      : "updating"
    : n.error
      ? "failed"
      : null;
  return {
    view: l(n.data) ? "empty" : "content",
    note,
  };
}
export { loadView };
