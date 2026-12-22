import { memo } from "react";
import { a as aiAssistantIcon } from "./sparkles";
const menu =
  '<path d="M4 6l16 0" /> <path d="M4 12l16 0" /> <path d="M4 18l16 0" />';
const deviceTvIcon =
  '<path d="M3 7m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /> <path d="M16 3l-4 4l-4 -4" />';
const activity = '<path d="M3 12h4l3 8l4 -16l3 8h4" />';
const add = '<path d="M12 5l0 14" /> <path d="M5 12l14 0" />';
const adjust =
  '<path d="M14 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M4 6l8 0" /> <path d="M16 6l4 0" /> <path d="M8 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M4 12l2 0" /> <path d="M10 12l10 0" /> <path d="M17 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M4 18l11 0" /> <path d="M19 18l1 0" />';
const aiContextIcon =
  '<path d="M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /> <path d="M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0z" />';
const appearance =
  '<path d="M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25" /> <path d="M8.5 10.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12.5 7.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M16.5 10.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const arrowUpRightIcon = '<path d="M17 7l-10 10" /> <path d="M8 7l9 0l0 9" />';
const assetValueIcon =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M14.8 9a2 2 0 0 0 -1.8 -1h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1 -1.8 -1" /> <path d="M12 7v10" />';
const back =
  '<path d="M5 12l14 0" /> <path d="M5 12l6 6" /> <path d="M5 12l6 -6" />';
const bestResultIcon =
  '<path d="M8 21l8 0" /> <path d="M12 17l0 4" /> <path d="M7 4l10 0" /> <path d="M17 4v8a5 5 0 0 1 -10 0v-8" /> <path d="M5 9m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19 9m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />';
const brandGithubIcon =
  '<path d="M9 19c-4.3 1.4 -4.3 -2.5 -6 -3m12 5v-3.5c0 -1 .1 -1.4 -.5 -2c2.8 -.3 5.5 -1.4 5.5 -6a4.6 4.6 0 0 0 -1.3 -3.2a4.2 4.2 0 0 0 -.1 -3.2s-1.1 -.3 -3.5 1.3a12.3 12.3 0 0 0 -6.2 0c-2.4 -1.6 -3.5 -1.3 -3.5 -1.3a4.2 4.2 0 0 0 -.1 3.2a4.6 4.6 0 0 0 -1.3 3.2c0 4.6 2.7 5.7 5.5 6c-.6 .6 -.6 1.2 -.5 2v3.5" />';
const world =
  '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" /> <path d="M3.6 9h16.8" /> <path d="M3.6 15h16.8" /> <path d="M11.5 3a17 17 0 0 0 0 18" /> <path d="M12.5 3a17 17 0 0 1 0 18" />';
const carrierEnterpriseIcon =
  '<path d="M13 3l0 7l6 0l-8 11l0 -7l-6 0l8 -11" />';
const carrierPremiumIcon = '<path d="M12 6l4 6l5 -4l-2 10h-14l-2 -10l5 4z" />';
const traffic =
  '<path d="M3 13a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M15 9a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M9 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M4 20h14" />';
const chartLineIcon =
  '<path d="M4 19l16 0" /> <path d="M4 15l4 -6l4 2l4 -5l4 4" />';
const clear =
  '<path d="M4 7l16 0" /> <path d="M10 11l0 6" /> <path d="M14 11l0 6" /> <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" /> <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" />';
const clockIcon =
  '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" /> <path d="M12 7v5l3 3" />';
const close = '<path d="M18 6l-12 12" /> <path d="M6 6l12 12" />';
const collapse = '<path d="M6 15l6 -6l6 6" />';
const compare =
  '<path d="M11 16h10" /> <path d="M11 16l4 4" /> <path d="M11 16l4 -4" /> <path d="M13 8h-10" /> <path d="M13 8l-4 4" /> <path d="M13 8l-4 -4" />';
const connectGapsIcon =
  '<path d="M9 15l6 -6" /> <path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464" /> <path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463" />';
const testConnectionIcon =
  '<path d="M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5z" /> <path d="M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5z" /> <path d="M3 21l2.5 -2.5" /> <path d="M18.5 5.5l2.5 -2.5" /> <path d="M10 11l-2 2" /> <path d="M13 14l-2 2" />';
const copy =
  '<path d="M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z" /> <path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1" />';
const chipIcon =
  '<path d="M5 5m0 1a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1z" /> <path d="M9 9h6v6h-6z" /> <path d="M3 10h2" /> <path d="M3 14h2" /> <path d="M10 3v2" /> <path d="M14 3v2" /> <path d="M21 10h-2" /> <path d="M21 14h-2" /> <path d="M14 21v-2" /> <path d="M10 21v-2" />';
const createFolderIcon =
  '<path d="M12 19h-7a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v3.5" /> <path d="M16 19h6" /> <path d="M19 16v6" />';
const customCssIcon =
  '<path d="M7 8l-4 4l4 4" /> <path d="M17 8l4 4l-4 4" /> <path d="M14 4l-4 16" />';
const dashboard =
  '<path d="M12 13m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M13.45 11.55l2.05 -2.05" /> <path d="M6.4 20a9 9 0 1 1 11.2 0z" />';
const hostname =
  '<path d="M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10z" /> <path d="M7 20h10" /> <path d="M9 16v4" /> <path d="M15 16v4" />';
const disk =
  '<path d="M12 6m-8 0a8 3 0 1 0 16 0a8 3 0 1 0 -16 0" /> <path d="M4 6v6a8 3 0 0 0 16 0v-6" /> <path d="M4 12v6a8 3 0 0 0 16 0v-6" />';
const download =
  '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2" /> <path d="M7 11l5 5l5 -5" /> <path d="M12 4l0 12" />';
const editIcon =
  '<path d="M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1" /> <path d="M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415z" /> <path d="M16 5l3 3" />';
const error =
  '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" /> <path d="M12 8v4" /> <path d="M12 16h.01" />';
const exitFullscreenIcon =
  '<path d="M15 19v-2a2 2 0 0 1 2 -2h2" /> <path d="M15 5v2a2 2 0 0 0 2 2h2" /> <path d="M5 15h2a2 2 0 0 1 2 2v2" /> <path d="M5 9h2a2 2 0 0 0 2 -2v-2" />';
const expand = '<path d="M6 9l6 6l6 -6" />';
const expandToolbarIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M4 9l16 0" />';
const expiringAssetsIcon =
  '<path d="M13 21h-7a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v3" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h12.5" /> <path d="M21 15h-2.5a1.5 1.5 0 0 0 0 3h1a1.5 1.5 0 0 1 0 3h-2.5" /> <path d="M19 21v1m0 -8v1" />';
const expiry =
  '<path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h16" /> <path d="M11 15h1" /> <path d="M12 15v3" />';
const externalLinkIcon =
  '<path d="M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6" /> <path d="M11 13l9 -9" /> <path d="M15 4h5v5" />';
const file =
  '<path d="M14 3v4a1 1 0 0 0 1 1h4" /> <path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z" />';
const fileCodeIcon =
  '<path d="M14 3v4a1 1 0 0 0 1 1h4" /> <path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z" /> <path d="M10 13l-1 2l1 2" /> <path d="M14 13l1 2l-1 2" />';
const settings =
  '<path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z" /> <path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" />';
const wallpaper =
  '<path d="M15 8h.01" /> <path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z" /> <path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5" /> <path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3" />';
const fileTextIcon =
  '<path d="M14 3v4a1 1 0 0 0 1 1h4" /> <path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z" /> <path d="M9 9l1 0" /> <path d="M9 13l6 0" /> <path d="M9 17l6 0" />';
const folderIcon =
  '<path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2" />';
const forward =
  '<path d="M5 12l14 0" /> <path d="M13 18l6 -6" /> <path d="M13 6l6 6" />';
const fullscreen =
  '<path d="M16 4l4 0l0 4" /> <path d="M14 10l6 -6" /> <path d="M8 20l-4 0l0 -4" /> <path d="M4 20l6 -6" /> <path d="M16 20l4 0l0 -4" /> <path d="M14 14l6 6" /> <path d="M8 4l-4 0l0 4" /> <path d="M4 4l6 6" />';
const checkCircleIcon =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M9 12l2 2l4 -4" />';
const heartbeat =
  '<path d="M19.5 13.572l-7.5 7.428l-2.896 -2.868m-6.117 -8.104a5 5 0 0 1 9.013 -3.022a5 5 0 1 1 7.5 6.572" /> <path d="M3 13h2l2 3l2 -6l1 3h3" />';
const help =
  '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" /> <path d="M12 16v.01" /> <path d="M12 13a2 2 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483" />';
const hidePasswordIcon =
  '<path d="M10.585 10.587a2 2 0 0 0 2.829 2.828" /> <path d="M16.681 16.673a8.717 8.717 0 0 1 -4.681 1.327c-3.6 0 -6.6 -2 -9 -6c1.272 -2.12 2.712 -3.678 4.32 -4.674m2.86 -1.146a9.055 9.055 0 0 1 1.82 -.18c3.6 0 6.6 2 9 6c-.666 1.11 -1.379 2.067 -2.138 2.87" /> <path d="M3 3l18 18" />';
const history =
  '<path d="M12 8l0 4l2 2" /> <path d="M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5" />';
const home =
  '<path d="M5 12l-2 0l9 -9l9 9l-2 0" /> <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7" /> <path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6" />';
const info =
  '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" /> <path d="M12 9h.01" /> <path d="M11 12h1v4h1" />';
const load =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M13.41 10.59l2.59 -2.59" /> <path d="M7 12a5 5 0 0 1 5 -5" />';
const loading = '<path d="M12 3a9 9 0 1 0 9 9" />';
const lock =
  '<path d="M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z" /> <path d="M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0" /> <path d="M8 11v-4a4 4 0 1 1 8 0v4" />';
const login =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M12 10m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /> <path d="M6.168 18.849a4 4 0 0 1 3.832 -2.849h4a4 4 0 0 1 3.834 2.855" />';
const logout =
  '<path d="M14 8v-2a2 2 0 0 0 -2 -2h-7a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7a2 2 0 0 0 2 -2v-2" /> <path d="M9 12h12l-3 -3" /> <path d="M18 15l3 -3" />';
const map2Icon =
  '<path d="M12 18.5l-3 -1.5l-6 3v-13l6 -3l6 3l6 -3v7.5" /> <path d="M9 4v13" /> <path d="M15 7v5.5" /> <path d="M21.121 20.121a3 3 0 1 0 -4.242 0c.418 .419 1.125 1.045 2.121 1.879c1.051 -.89 1.759 -1.516 2.121 -1.879z" /> <path d="M19 18v.01" />';
const mapPinQuestionIcon =
  '<path d="M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /> <path d="M14.997 19.317l-1.583 1.583a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 13.657 -5.584" /> <path d="M19 22v.01" /> <path d="M19 19a2.003 2.003 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483" />';
const memory =
  '<path d="M7 21h10a2 2 0 0 0 2 -2v-14a2 2 0 0 0 -2 -2h-6.172a2 2 0 0 0 -1.414 .586l-3.828 3.828a2 2 0 0 0 -.586 1.414v10.172a2 2 0 0 0 2 2z" /> <path d="M13 6v2" /> <path d="M16 6v2" /> <path d="M10 7v1" />';
const merchant =
  '<path d="M3 21l18 0" /> <path d="M3 7v1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1h-18l2 -4h14l2 4" /> <path d="M5 21l0 -10.15" /> <path d="M19 21l0 -10.15" /> <path d="M9 21v-4a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v4" />';
const more =
  '<path d="M5 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M19 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const moveDownIcon =
  '<path d="M12 5l0 14" /> <path d="M18 13l-6 6" /> <path d="M6 13l6 6" />';
const moveUpIcon =
  '<path d="M12 5l0 14" /> <path d="M18 11l-6 -6" /> <path d="M6 11l6 -6" />';
const network =
  '<path d="M6 9a6 6 0 1 0 12 0a6 6 0 0 0 -12 0" /> <path d="M12 3c1.333 .333 2 2.333 2 6s-.667 5.667 -2 6" /> <path d="M12 3c-1.333 .333 -2 2.333 -2 6s.667 5.667 2 6" /> <path d="M6 9h12" /> <path d="M3 20h7" /> <path d="M14 20h7" /> <path d="M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /> <path d="M12 15v3" />';
const networkSpeedIcon =
  '<path d="M7 10h14l-4 -4" /> <path d="M17 14h-14l4 4" />';
const chevronRightIcon = '<path d="M9 6l6 6l-6 6" />';
const offline =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M10 10l4 4m0 -4l-4 4" />';
const packageIcon =
  '<path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5" /> <path d="M12 12l8 -4.5" /> <path d="M12 12l0 9" /> <path d="M12 12l-8 -4.5" /> <path d="M16 5.25l-8 4.5" />';
const packetLossIcon =
  '<path d="M6 18v-3" /> <path d="M10 18v-6" /> <path d="M14 18v-4" /> <path d="M14 10v-1" /> <path d="M18 14v-8" /> <path d="M3 3l18 18" />';
const passkey =
  '<path d="M18.9 7a8 8 0 0 1 1.1 5v1a6 6 0 0 0 .8 3" /> <path d="M8 11a4 4 0 0 1 8 0v1a10 10 0 0 0 2 6" /> <path d="M12 11v2a14 14 0 0 0 2.5 8" /> <path d="M8 15a18 18 0 0 0 1.8 6" /> <path d="M4.9 19a22 22 0 0 1 -.9 -7v-1a8 8 0 0 1 12 -6.95" />';
const password =
  '<path d="M12 10v4" /> <path d="M10 13l4 -2" /> <path d="M10 11l4 2" /> <path d="M5 10v4" /> <path d="M3 13l4 -2" /> <path d="M3 11l4 2" /> <path d="M19 10v4" /> <path d="M17 13l4 -2" /> <path d="M17 11l4 2" />';
const pause =
  '<path d="M6 5m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z" /> <path d="M14 5m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z" />';
const peakHoursIcon =
  '<path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z" /> <path d="M17 4a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2" /> <path d="M19 11h2m-1 -1v2" />';
const showPasswordIcon =
  '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /> <path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6" />';
const previous = '<path d="M15 6l-6 6l6 6" />';
const processes =
  '<path d="M13 5h8" /> <path d="M13 9h5" /> <path d="M13 15h8" /> <path d="M13 19h5" /> <path d="M3 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M3 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />';
const propeller =
  '<path d="M12 13m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /> <path d="M14.167 10.5c.722 -1.538 1.156 -3.043 1.303 -4.514c.22 -1.63 -.762 -2.986 -3.47 -2.986s-3.69 1.357 -3.47 2.986c.147 1.471 .581 2.976 1.303 4.514" /> <path d="M13.169 16.751c.97 1.395 2.057 2.523 3.257 3.386c1.3 1 2.967 .833 4.321 -1.512c1.354 -2.345 .67 -3.874 -.85 -4.498c-1.348 -.608 -2.868 -.985 -4.562 -1.128" /> <path d="M8.664 13c-1.693 .143 -3.213 .52 -4.56 1.128c-1.522 .623 -2.206 2.153 -.852 4.498s3.02 2.517 4.321 1.512c1.2 -.863 2.287 -1.991 3.258 -3.386" />';
const refresh =
  '<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4" /> <path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4" />';
const report =
  '<path d="M8 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h5.697" /> <path d="M18 14v4h4" /> <path d="M18 11v-4a2 2 0 0 0 -2 -2h-2" /> <path d="M8 3m0 2a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z" /> <path d="M18 18m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /> <path d="M8 11h4" /> <path d="M8 15h3" />';
const reset =
  '<path d="M3.06 13a9 9 0 1 0 .49 -4.087" /> <path d="M3 4.001v5h5" /> <path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const route =
  '<path d="M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /> <path d="M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4z" /> <path d="M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5" />';
const router =
  '<path d="M3 13m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /> <path d="M17 17l0 .01" /> <path d="M13 17l0 .01" /> <path d="M15 13l0 -2" /> <path d="M11.75 8.75a4 4 0 0 1 6.5 0" /> <path d="M8.5 6.5a8 8 0 0 1 13 0" />';
const search =
  '<path d="M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0" /> <path d="M21 21l-6 -6" />';
const selected = '<path d="M5 12l5 5l10 -10" />';
const send =
  '<path d="M10 14l11 -11" /> <path d="M21 3l-6.5 18a.55 .55 0 0 1 -1 0l-3.5 -7l-7 -3.5a.55 .55 0 0 1 0 -1l18 -6.5" />';
const server =
  '<path d="M3 4m0 3a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3z" /> <path d="M3 12m0 3a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3z" /> <path d="M7 8l0 .01" /> <path d="M7 16l0 .01" />';
const share =
  '<path d="M8 9h-1a2 2 0 0 0 -2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-8a2 2 0 0 0 -2 -2h-1" /> <path d="M12 14v-11" /> <path d="M9 6l3 -3l3 3" />';
const shieldCheckIcon =
  '<path d="M11.46 20.846a12 12 0 0 1 -7.96 -14.846a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 -.09 7.06" /> <path d="M15 19l2 2l4 -4" />';
const shieldLockIcon =
  '<path d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3" /> <path d="M12 11m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 12l0 2.5" />';
const siteNavigationIcon =
  '<path d="M4 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M14 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M4 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M14 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />';
const sort =
  '<path d="M3 9l4 -4l4 4m-4 -4v14" /> <path d="M21 15l-4 4l-4 -4m4 4v-14" />';
const start = '<path d="M7 4v16l13 -8z" />';
const tag =
  '<path d="M7.5 7.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z" />';
const tags =
  '<path d="M3 8v4.172a2 2 0 0 0 .586 1.414l5.71 5.71a2.41 2.41 0 0 0 3.408 0l3.592 -3.592a2.41 2.41 0 0 0 0 -3.408l-5.71 -5.71a2 2 0 0 0 -1.414 -.586h-4.172a2 2 0 0 0 -2 2z" /> <path d="M18 19l1.592 -1.592a4.82 4.82 0 0 0 0 -6.816l-4.592 -4.592" /> <path d="M7 10h-.01" />';
const target =
  '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0" /> <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />';
const targets =
  '<path d="M9 6l11 0" /> <path d="M9 12l11 0" /> <path d="M9 18l11 0" /> <path d="M5 6l0 .01" /> <path d="M5 12l0 .01" /> <path d="M5 18l0 .01" />';
const terminal =
  '<path d="M8 9l3 3l-3 3" /> <path d="M13 15l3 0" /> <path d="M3 4m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" />';
const themeDarkIcon =
  '<path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z" />';
const themeLightIcon =
  '<path d="M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /> <path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7" />';
const thermometer =
  '<path d="M19 5a2.828 2.828 0 0 1 0 4l-8 8h-4v-4l8 -8a2.828 2.828 0 0 1 4 0z" /> <path d="M16 7l-1.5 -1.5" /> <path d="M13 10l-1.5 -1.5" /> <path d="M10 13l-1.5 -1.5" /> <path d="M7 17l-3 3" />';
const tool =
  '<path d="M7 10h3v-3l-3.5 -3.5a6 6 0 0 1 8 8l6 6a2 2 0 0 1 -3 3l-6 -6a6 6 0 0 1 -8 -8l3.5 3.5" />';
const trafficQuotaIcon =
  '<path d="M10 3.2a9 9 0 1 0 10.8 10.8a1 1 0 0 0 -1 -1h-6.8a2 2 0 0 1 -2 -2v-7a.9 .9 0 0 0 -1 -.8" /> <path d="M15 3.5a9 9 0 0 1 5.5 5.5h-4.5a1 1 0 0 1 -1 -1v-4.5" />';
const trafficTotalInIcon =
  '<path d="M19 18a3.5 3.5 0 0 0 0 -7h-1a5 4.5 0 0 0 -11 -2a4.6 4.4 0 0 0 -2.1 8.4" /> <path d="M12 13l0 9" /> <path d="M9 19l3 3l3 -3" />';
const trafficTotalOutIcon =
  '<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-1" /> <path d="M9 15l3 -3l3 3" /> <path d="M12 12l0 9" />';
const unlockStatusIcon =
  '<path d="M20.946 12.99a9 9 0 1 0 -9.46 7.995" /> <path d="M3.6 9h16.8" /> <path d="M3.6 15h13.9" /> <path d="M11.5 3a17 17 0 0 0 0 18" /> <path d="M12.5 3a16.997 16.997 0 0 1 2.311 12.001" /> <path d="M15 19l2 2l4 -4" />';
const upload =
  '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2" /> <path d="M7 9l5 -5l5 5" /> <path d="M12 4l0 12" />';
const viewListIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M4 14m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" />';
const warning =
  '<path d="M12 9v4" /> <path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z" /> <path d="M12 16h.01" />';
const fallbackSvg =
  '<path d="M8 8a3.5 3 0 0 1 3.5 -3h1a3.5 3 0 0 1 3.5 3a3 3 0 0 1 -2 3a3 4 0 0 0 -2 4" /> <path d="M12 19l0 .01" />';
const ICON_NAMES = [
  "menu",
  "device-tv",
  "activity",
  "add",
  "adjust",
  "ai-assistant",
  "ai-context",
  "appearance",
  "arrow-up-right",
  "asset-value",
  "back",
  "best-result",
  "brand-github",
  "carrier-backbone",
  "carrier-enterprise",
  "carrier-premium",
  "chart-bar",
  "chart-line",
  "clear",
  "clock",
  "close",
  "collapse",
  "compare",
  "connect-gaps",
  "connections",
  "copy",
  "copy-link",
  "cpu",
  "create-folder",
  "custom-css",
  "dashboard",
  "delete",
  "device-desktop",
  "diagnosis",
  "disk",
  "download",
  "edit",
  "error",
  "exit-fullscreen",
  "expand",
  "expand-toolbar",
  "expiring-assets",
  "expiry",
  "external-link",
  "file",
  "file-code",
  "file-config",
  "file-image",
  "file-text",
  "folder",
  "forward",
  "fullscreen",
  "glass-effect",
  "gpu",
  "group",
  "healthy",
  "heartbeat",
  "help",
  "hidden",
  "hide",
  "hide-password",
  "history",
  "home",
  "hostname",
  "info",
  "latency",
  "load",
  "loading",
  "lock",
  "login",
  "logout",
  "map-2",
  "map-pin",
  "map-pin-question",
  "memory",
  "merchant",
  "more",
  "move-down",
  "move-up",
  "network",
  "network-quality",
  "network-speed",
  "next",
  "offline",
  "online",
  "open",
  "package",
  "packet-loss",
  "parent-directory",
  "passkey",
  "password",
  "pause",
  "peak-hours",
  "preview",
  "previous",
  "processes",
  "propeller",
  "refresh",
  "rename",
  "report",
  "reset",
  "root-directory",
  "route",
  "router",
  "scroll-bottom",
  "search",
  "selected",
  "send",
  "server",
  "settings",
  "share",
  "shield-check",
  "shield-lock",
  "show-password",
  "site-navigation",
  "sort",
  "sort-asc",
  "sort-desc",
  "stable-running",
  "start",
  "success",
  "tag",
  "tags",
  "target",
  "targets",
  "terminal",
  "test-connection",
  "theme-dark",
  "theme-light",
  "theme-system",
  "thermometer",
  "tool",
  "traffic",
  "traffic-in",
  "traffic-out",
  "traffic-quota",
  "traffic-total-in",
  "traffic-total-out",
  "transfer-total",
  "unlock-status",
  "upload",
  "uptime",
  "view-grid",
  "view-list",
  "visible",
  "wallpaper",
  "warning",
  "world",
];
const ICONS = {
  menu,
  "device-tv": deviceTvIcon,
  activity,
  add,
  adjust,
  "ai-assistant": aiAssistantIcon,
  "ai-context": aiContextIcon,
  appearance,
  "arrow-up-right": arrowUpRightIcon,
  "asset-value": assetValueIcon,
  back,
  "best-result": bestResultIcon,
  "brand-github": brandGithubIcon,
  "carrier-backbone": world,
  "carrier-enterprise": carrierEnterpriseIcon,
  "carrier-premium": carrierPremiumIcon,
  "chart-bar": traffic,
  "chart-line": chartLineIcon,
  clear,
  clock: clockIcon,
  close,
  collapse,
  compare,
  "connect-gaps": connectGapsIcon,
  connections: testConnectionIcon,
  copy,
  "copy-link": connectGapsIcon,
  cpu: chipIcon,
  "create-folder": createFolderIcon,
  "custom-css": customCssIcon,
  dashboard,
  delete: clear,
  "device-desktop": hostname,
  diagnosis: testConnectionIcon,
  disk,
  download,
  edit: editIcon,
  error,
  "exit-fullscreen": exitFullscreenIcon,
  expand,
  "expand-toolbar": expandToolbarIcon,
  "expiring-assets": expiringAssetsIcon,
  expiry,
  "external-link": externalLinkIcon,
  file,
  "file-code": fileCodeIcon,
  "file-config": settings,
  "file-image": wallpaper,
  "file-text": fileTextIcon,
  folder: folderIcon,
  forward,
  fullscreen,
  "glass-effect": aiAssistantIcon,
  gpu: chipIcon,
  group: folderIcon,
  healthy: checkCircleIcon,
  heartbeat,
  help,
  hidden: hidePasswordIcon,
  hide: hidePasswordIcon,
  "hide-password": hidePasswordIcon,
  history,
  home,
  hostname,
  info,
  latency: clockIcon,
  load,
  loading,
  lock,
  login,
  logout,
  "map-2": map2Icon,
  "map-pin": aiContextIcon,
  "map-pin-question": mapPinQuestionIcon,
  memory,
  merchant,
  more,
  "move-down": moveDownIcon,
  "move-up": moveUpIcon,
  network,
  "network-quality": activity,
  "network-speed": networkSpeedIcon,
  next: chevronRightIcon,
  offline,
  online: checkCircleIcon,
  open: chevronRightIcon,
  package: packageIcon,
  "packet-loss": packetLossIcon,
  "parent-directory": moveUpIcon,
  passkey,
  password,
  pause,
  "peak-hours": peakHoursIcon,
  preview: showPasswordIcon,
  previous,
  processes,
  propeller,
  refresh,
  rename: editIcon,
  report,
  reset,
  "root-directory": home,
  route,
  router,
  "scroll-bottom": moveDownIcon,
  search,
  selected,
  send,
  server,
  settings,
  share,
  "shield-check": shieldCheckIcon,
  "shield-lock": shieldLockIcon,
  "show-password": showPasswordIcon,
  "site-navigation": siteNavigationIcon,
  sort,
  "sort-asc": collapse,
  "sort-desc": expand,
  "stable-running": shieldCheckIcon,
  start,
  success: checkCircleIcon,
  tag,
  tags,
  target,
  targets,
  terminal,
  "test-connection": testConnectionIcon,
  "theme-dark": themeDarkIcon,
  "theme-light": themeLightIcon,
  "theme-system": hostname,
  thermometer,
  tool,
  traffic,
  "traffic-in": moveDownIcon,
  "traffic-out": moveUpIcon,
  "traffic-quota": trafficQuotaIcon,
  "traffic-total-in": trafficTotalInIcon,
  "traffic-total-out": trafficTotalOutIcon,
  "transfer-total": networkSpeedIcon,
  "unlock-status": unlockStatusIcon,
  upload,
  uptime: clockIcon,
  "view-grid": siteNavigationIcon,
  "view-list": viewListIcon,
  visible: showPasswordIcon,
  wallpaper,
  warning,
  world,
};
const FALLBACK_ICON = fallbackSvg;
const TAG_ICONS = [
  "tag",
  "server",
  "database",
  "cloud",
  "device-desktop",
  "device-mobile",
  "cpu",
  "world",
  "shield",
  "lock",
  "wifi",
  "brand-docker",
  "brand-github",
  "brand-windows",
  "brand-apple",
  "brand-android",
  "alert-triangle",
  "check",
  "info-circle",
  "bell",
  "bolt",
  "flame",
  "snowflake",
  "droplet",
  "leaf",
  "rocket",
  "plane",
  "car",
  "truck",
  "shopping-cart",
  "user",
  "users",
  "settings",
  "tool",
  "home",
];
const registeredIcons = {};
function registerIcons(a) {
  for (const [t, h] of Object.entries(a)) {
    if (typeof h === "string") {
      registeredIcons[t] = h;
    }
  }
}
const SIZE_CLASSES = {
  xs: "text-xs",
  sm: "text-sm",
  base: "text-base",
  lg: "text-lg",
  placeholder: "ds-icon-placeholder",
};
const TONE_CLASSES = {
  muted: "text-theme-secondary",
  accent: "text-theme-accent",
  success: "text-theme-success",
  warning: "text-theme-warning",
  danger: "text-theme-error",
  info: "text-theme-info",
};
const warned = new Set();
function warnOnce(a) {
  if (!warned.has(a) && warned.size < 20) {
    warned.add(a);
    console.warn(a);
  }
}
function iconPath(name) {
  const t = Object.hasOwn(ICONS, name)
    ? ICONS[name]
    : Object.hasOwn(registeredIcons, name)
      ? registeredIcons[name]
      : undefined;
  if (t !== undefined) {
    return t;
  }
  warnOnce(`Unknown or unregistered icon key: ${name}`);
  return FALLBACK_ICON;
}
function optionClass(a, t, h) {
  if (t === undefined) {
    return "";
  }
  if (Object.hasOwn(a, t)) {
    return a[t];
  }
  warnOnce(`Invalid icon option: ${h}=${t}`);
  return "";
}
const Icon = memo(function ({ name, size, tone, spin, className }) {
  return (
    <svg
      className={[
        "ds-icon",
        optionClass(SIZE_CLASSES, size, "size"),
        optionClass(TONE_CLASSES, tone, "tone"),
        spin && "animate-spin",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{
        __html: iconPath(name),
      }}
    />
  );
});
export { Icon, TAG_ICONS };
// 后台用到的图标
export { ICON_NAMES, assetValueIcon, bestResultIcon, carrierEnterpriseIcon, chartLineIcon, checkCircleIcon, chevronRightIcon, close, collapse, compare, connectGapsIcon, customCssIcon, disk, error, expandToolbarIcon, expiringAssetsIcon, expiry, fallbackSvg, load, login, memory, merchant, offline, packetLossIcon, peakHoursIcon, processes, refresh, registerIcons, selected, server, settings, shieldLockIcon, start, targets, testConnectionIcon, trafficQuotaIcon, trafficTotalInIcon, trafficTotalOutIcon, unlockStatusIcon, upload, wallpaper, warning };
