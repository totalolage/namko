/** Whether the page was opened as the standalone Android install page. */
export const wantsInstall = (search: string) =>
  new URLSearchParams(search).get("install") === "android";
