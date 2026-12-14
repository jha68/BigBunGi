import { createContext, useContext } from "react";

export const SaaSContext = createContext(null);
export const useSaaS = () => useContext(SaaSContext);
