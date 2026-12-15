import { createContext } from "react";
import type { destination } from "../linking/destination";

export const PendingSection = createContext<ReturnType<typeof destination>>("/");
