import { cookies } from "next/headers";
import { personById } from "../config/client";

export const PERSON_COOKIE = "person";
/** STAND-IN for sign-in: the visitor picks whose desk to sit at. */
export const currentPerson = async () => personById((await cookies()).get(PERSON_COOKIE)?.value);
