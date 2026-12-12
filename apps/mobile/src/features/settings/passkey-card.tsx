"use client";
import type * as React from "react";
import { usePasskeyEditor, usePasskeyManagement } from "./use-passkey-management";
import { PasskeyRowView, PasskeyView } from "./components/passkey-view";
import type { PasskeySummary } from "./model";

export function PasskeyCard(): React.JSX.Element {
  const model = usePasskeyManagement();
  return (
    <PasskeyView model={model}>
      {model.passkeys.map((passkey, index) => (
        <PasskeyRow key={passkey.id} passkey={passkey} first={index === 0} />
      ))}
    </PasskeyView>
  );
}

function PasskeyRow({
  passkey,
  first,
}: {
  passkey: PasskeySummary;
  first: boolean;
}): React.JSX.Element {
  const model = usePasskeyEditor(passkey);
  return <PasskeyRowView model={model} passkey={passkey} first={first} />;
}
