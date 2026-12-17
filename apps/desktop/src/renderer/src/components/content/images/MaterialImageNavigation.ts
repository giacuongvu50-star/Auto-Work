import { createContext } from "react";
import type { MaterialImageRequest } from "./MaterialImageCreation";

/** Route a source document to the full image workspace without losing its insertion target. */
export const MaterialImageNavigation = createContext<((request: MaterialImageRequest) => void) | undefined>(undefined);
