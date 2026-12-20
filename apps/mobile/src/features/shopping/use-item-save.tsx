import { router } from "expo-router";
import { useState } from "react";
import { useSend } from "../session/hooks";
import { submit } from "../submit";

/** A link or reload can open the item sheet without a previous screen. */
export function closeItemSheet() {
  if (router.canGoBack()) router.back();
  else router.replace("/list");
}

export function useItemSave() {
  const send = useSend();
  const [error, fail] = useState("");
  return { error, save: submit({ send, fail, done: closeItemSheet }) };
}
