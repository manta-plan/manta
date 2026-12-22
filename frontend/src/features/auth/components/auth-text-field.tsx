// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useId, useState } from "react";
import { FiEye, FiEyeOff } from "react-icons/fi";

type AuthTextFieldProps = {
  label: string;
  name: string;
  type: "text" | "password";
  placeholder: string;
  autoComplete: string;
};

export function AuthTextField({
  label,
  name,
  type,
  placeholder,
  autoComplete,
}: AuthTextFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const password = type === "password";
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[11px] font-medium text-slate-500">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={password && visible ? "text" : type}
          autoComplete={autoComplete}
          required
          placeholder={placeholder}
          className={`focus:border-secondary w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-[13px] text-slate-900 outline-none ${password ? "pr-10" : ""}`}
        />
        {password && (
          <button
            type="button"
            aria-controls={id}
            aria-label={`${visible ? "Hide" : "Show"} password`}
            onClick={() => setVisible((shown) => !shown)}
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
    </div>
  );
}
