// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useId, useRef, useState } from "react";
import { FiEye, FiEyeOff } from "react-icons/fi";

type AuthTextFieldProps = {
  label: string;
  name: string;
  placeholder: string;
  autoComplete: string;
} & ({ type: "text" } | { type: "password"; visible: boolean; onToggle: () => void });

export function AuthTextField(props: AuthTextFieldProps) {
  const { label, name, type, placeholder, autoComplete } = props;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [trailingSpace, setTrailingSpace] = useState(false);
  const password = type === "password";
  const visible = password && props.visible;

  function removeTrailingSpaces() {
    const field = input.current!;
    field.value = field.value.trimEnd();
    setTrailingSpace(false);
    field.focus();
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[11px] font-medium text-slate-600">
        {label}
      </label>
      <div className="relative">
        <input
          ref={input}
          id={id}
          name={name}
          type={visible ? "text" : type}
          aria-describedby={trailingSpace ? `${id}-spaces` : undefined}
          onChange={
            password
              ? (event) => {
                  const value = event.currentTarget.value;
                  setTrailingSpace(value !== value.trimEnd());
                }
              : undefined
          }
          autoComplete={autoComplete}
          required
          placeholder={placeholder}
          className={`focus:border-secondary w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-[13px] text-slate-900 outline-none placeholder:text-slate-500 ${password ? "pr-10" : ""}`}
        />
        {password && (
          <button
            type="button"
            aria-controls={id}
            aria-label={`${visible ? "Hide" : "Show"} password`}
            onClick={props.onToggle}
            className="focus-visible:outline-secondary absolute inset-y-0 right-0 grid w-10 place-items-center rounded text-slate-600 hover:text-slate-900 focus-visible:outline-2 focus-visible:-outline-offset-2"
          >
            {visible ? (
              <FiEyeOff aria-hidden="true" size={16} />
            ) : (
              <FiEye aria-hidden="true" size={16} />
            )}
          </button>
        )}
      </div>
      {trailingSpace && (
        <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-slate-700">
          <span id={`${id}-spaces`} role="status">
            Your password ends with whitespace.
          </span>
          <button
            type="button"
            className="text-primary font-medium underline"
            onClick={removeTrailingSpaces}
          >
            Remove trailing spaces
          </button>
        </div>
      )}
    </div>
  );
}
