import { Redirect } from "expo-router";

// SessionGate exchanges the code before exposing this route.
export default function AndroidReturn() {
  return <Redirect href="/" />;
}
