import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AuthTextField } from "../components/auth-text-field";

it("masks the password and offers a non-submitting control only for that field", () => {
  const fields = renderToStaticMarkup(
    <form>
      <AuthTextField
        label="Username"
        name="username"
        type="text"
        autoComplete="username"
        placeholder="Username"
      />
      <AuthTextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        placeholder="Password"
      />
    </form>,
  );
  expect(fields.match(/<button\b/g)).toHaveLength(1);
  expect(fields).toContain('type="button"');
  expect(fields).toContain('aria-label="Show password"');
  const input = fields.match(/<input[^>]*type="password"[^>]*>/)?.[0];
  expect(input).toContain('autoComplete="current-password"');
  expect(input).toContain(`id="${fields.match(/aria-controls="([^"]+)"/)?.[1]}"`);
});
