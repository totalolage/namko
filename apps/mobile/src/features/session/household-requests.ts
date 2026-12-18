import { createContext, useContext } from "react";
import type { PendingRequest } from "../../../../../packages/core/src/home";

export const HouseholdRequests = createContext<readonly PendingRequest[]>([]);
export const usePendingRequests = () => useContext(HouseholdRequests);
