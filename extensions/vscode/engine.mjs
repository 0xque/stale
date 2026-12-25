import { analyzeFolder } from "./analyze.mjs";
process.once("message", ({ root, mode }) => {
  let result;
  try {
    result = analyzeFolder(root, mode, (seconds) => process.send({ seconds }));
  } catch {
    result = {
      error:
        "Could not read this workspace. Check its Git metadata and permissions.",
    };
  }
  process.send({ result }, () => {
    if (process.connected) process.disconnect();
  });
});
