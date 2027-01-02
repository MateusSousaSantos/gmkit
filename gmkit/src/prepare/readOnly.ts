import { createContext, useContext } from "react";

/** Cards are only read, as in Play (design/play.md): no fields, no adding, no removing. Rules and handouts still open. */
export const ReadOnly = createContext(false);
export const useReadOnly = () => useContext(ReadOnly);
