import { createContext, useContext } from "react";
import type { Row } from "../core";

export const Remove = createContext<(row: Row) => void>(() => undefined);
export const useRemove = () => useContext(Remove);
