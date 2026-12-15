import { Redirect } from "expo-router";
import { useContext } from "react";
import { PendingSection } from "../../src/features/session/pending-section";

// SessionGate exchanges the code before exposing this route.
export default function AndroidReturn() {
  return <Redirect href={useContext(PendingSection)} />;
}
