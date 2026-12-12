import "server-only";
import path from "path";
import fs from "fs";
import { setLetterLogo } from "./letters";

// letters rendered on the server embed the logo from disk
setLetterLogo({ data: fs.readFileSync(path.join(process.cwd(), "public", "eobi-logo.png")), format: "png" });

export { LettersDoc, Letter } from "./letters";
export type { LetterData } from "./letters";
