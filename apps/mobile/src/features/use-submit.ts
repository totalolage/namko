import { router } from "expo-router";
import { useState } from "react";
import { useSend } from "./session/hooks";
import { submit } from "./submit";

/** A form's last validation error and its submit, which goes back by default. */
export function useSubmit(done: () => void = router.back) {
  const send = useSend();
  const [error, setError] = useState("");
  return { error, submit: submit({ send, fail: setError, done }) };
}
