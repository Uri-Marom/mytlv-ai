import { createContext, useContext } from "react";
export const Ctx = createContext(null);
/** App-wide state and actions; see Fomo.jsx for what is in it. */
export const useApp = () => useContext(Ctx);
