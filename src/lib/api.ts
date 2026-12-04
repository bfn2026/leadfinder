import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabase";

/** Calls a LeadFinder edge function with the signed-in user's session and returns its JSON, or throws a readable error. */
export async function callFunction<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? `Request failed (${error.context.status})`);
    }
    throw new Error(error.message || "Network error. Check your connection.");
  }
  return data as T;
}
