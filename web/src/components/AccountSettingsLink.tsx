// "Settings › Accounts" in a sentence on an Insights view, as a link there. `back` is the view its
// back link returns to; `edit` opens that account's sheet.
export function AccountSettingsLink({ back, edit }: { back: string; edit?: string }) {
  const params = new URLSearchParams({ from: 'insights', back, ...(edit ? { edit } : {}) });
  return <a href={`#/settings/accounts?${params}`}>Settings › Accounts</a>;
}
