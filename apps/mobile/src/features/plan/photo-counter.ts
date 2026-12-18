import { createContext, useContext } from "react";

export const PhotoCounter = createContext(false);

export function usePhotoCounter(): boolean {
  return useContext(PhotoCounter);
}
