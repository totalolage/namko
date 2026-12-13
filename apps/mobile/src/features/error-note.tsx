import { Note } from "../ui/note";

/** A form's validation error. Nothing while the form is valid. */
export function ErrorNote({ error }: { readonly error: string }) {
  if (error === "") return null;
  return <Note title={error} tone="warn" />;
}
