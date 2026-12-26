import { chromium } from "playwright";
import { recordsIn } from "./engines.ts";

// A file for each engine, so they run side by side.
recordsIn(chromium);
