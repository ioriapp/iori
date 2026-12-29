import { ruleTester } from "./rule-tester.mjs";
import rule from "../rules/no-dynamic-dialog-frame.mjs";

ruleTester.run("no-dynamic-dialog-frame", rule, {
  valid: [
    '<DialogContent frame="work" />',
    '<DialogContent frame="work-compact" />',
    '<DialogContent frame={"work-tall"} />',
    "<DialogContent />",
    '<DialogContent {...props} frame="work" />',
    "<Preview frame={frame} />",
  ],
  invalid: [
    '<DialogContent frame={cond ? "work" : "confirm"} />',
    "<DialogContent frame={frame} />",
    '<DialogContent frame="work" {...props} />',
    "<DialogContent {...{frame: value}} />",
    'import { DialogContent as Content } from "./dialog"; const view=<Content frame={frame}/>;',
    "<UI.DialogContent frame={frame} />",
  ].map((code) => ({ code, errors: [{ messageId: "dynamicFrame" }] })),
});
