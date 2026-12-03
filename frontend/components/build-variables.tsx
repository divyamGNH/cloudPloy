"use client";

import { useRef, useState } from "react";

export type BuildVariable = { key: string; value: string };

export function readBuildVariables(fields: FormData) {
  return Array.from(fields.entries()).flatMap(([name, key]) => name.startsWith("build-variable-key-")
    ? [{ key: String(key).trim(), value: String(fields.get(name.replace("-key-", "-value-")) ?? "") }]
    : []);
}

export function BuildVariables({ initial = [] }: { initial?: BuildVariable[] }) {
  const nextId = useRef(initial.length);
  const [rows, setRows] = useState(() => initial.map((variable, id) => ({ ...variable, id })));

  function add() {
    const id = nextId.current++;
    setRows((previous) => [...previous, { id, key: "", value: "" }]);
  }

  return <fieldset className="variables">
    <legend>Build variables</legend>
    <p className="muted">Non-secret settings available during the build.</p>
    {rows.map((row) => <div className="variable-row" key={row.id}>
      <input name={`build-variable-key-${row.id}`} aria-label="Variable name" placeholder="KEY" defaultValue={row.key} required />
      <input name={`build-variable-value-${row.id}`} aria-label="Variable value" placeholder="Value" defaultValue={row.value} />
      <button type="button" className="button secondary" onClick={() => setRows((previous) => previous.filter(({ id }) => id !== row.id))}>Remove</button>
    </div>)}
    <button type="button" className="button secondary" onClick={add}>Add variable</button>
  </fieldset>;
}
