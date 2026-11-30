import "server-only";
import { cookies } from "next/headers";
import { FOLDS_COOKIE, parseFolds, type FoldState } from "./folds";

/** The folds remembered on the device of this request (src/lib/ui/folds.ts). */
export async function foldState(): Promise<FoldState> {
  return parseFolds((await cookies()).get(FOLDS_COOKIE)?.value);
}
