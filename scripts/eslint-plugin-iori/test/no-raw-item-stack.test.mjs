import { ruleTester } from "./rule-tester.mjs";
import rule from "../rules/no-raw-item-stack.mjs";

ruleTester.run("no-raw-item-stack", rule, {
  valid: [
    '<section className="grid justify-items-start">{allowed ? <p>Allowed</p> : <><p>Requires permission</p><Button>Allow</Button></>}</section>',
    '<div className="grid justify-items-start"><p className="font-mono">{url}</p><p>{hint}</p><Button>Copy</Button></div>',
    '<SettingsSection title={choose}>{hosts.map(host => <FieldRow key={host.id} label={host.name} description={hint}><Button variant="outline">Open Updates</Button></FieldRow>)}</SettingsSection>',
    '<FieldRow label="Version"><Button variant="link">Open Updates</Button></FieldRow>',
    '<SettingsSection description={<Button variant="link">Add Host</Button>} />',
    "<Dialog><div><strong>{summary}</strong><p>{message}</p><Button>Cancel</Button></div></Dialog>",
    "<AsyncState><section><h2>Failed</h2><span>{detail}</span><Button>Retry</Button></section></AsyncState>",
    '<p><strong className="font-medium">Host</strong> <Button variant="link">Details</Button></p>',
    '<Button asChild variant="link"><a href="https://example.org/">Docs</a></Button>',
    '<div className="flex items-center"><span className="font-semibold">File</span><span>{size}</span><Button>Copy</Button></div>',
    "<div><h2>Setup</h2><div>{host}</div><Button>Settings</Button>{error && <p>{error}</p>}<Button>Install</Button></div>",
  ],
  invalid: [
    {
      code: "<div><strong>{host.name}</strong><p>{hint}</p><Button>Open Updates</Button></div>",
      errors: [{ messageId: "stack" }, { messageId: "heading" }],
    },
    {
      code: '<div>{outdated.map(host => <div key={host.publicKey} className="grid justify-items-start gap-2 wrap-anywhere"><strong>{host.hostName}</strong><p>{hint}</p><Button variant="outline">Open Updates</Button></div>)}<Button variant="link" className="h-auto justify-self-start whitespace-normal">Install manually</Button></div>',
      errors: [
        { messageId: "stack" },
        { messageId: "heading" },
        { messageId: "link" },
      ],
    },
    ...[
      '<div><div className="font-semibold">{host.name}</div><p>{hint}</p><Button>Update</Button></div>',
      '<section className="flex flex-col"><span className={cn("font-semibold", muted)}>{name}</span><span>{hint}</span>{ready && <Button/>}</section>',
      '<div className="grid justify-items-start"><><p className="font-semibold">Title</p><p>Description</p><Button/></></div>',
      '<div className="grid justify-items-start"><span>{name}</span><p>{hint}</p><Button/></div>',
      'import { Button as Action } from "./button"; const view = <div><h3>Host</h3><p>{hint}</p><Action/></div>',
    ].map((code) => ({ code, errors: [{ messageId: "stack" }] })),
    ...[
      "<div><strong>{name}</strong></div>",
      "<section><strong>{name}</strong></section>",
      "<Collapsible><strong>{name}</strong></Collapsible>",
    ].map((code) => ({ code, errors: [{ messageId: "heading" }] })),
    ...[
      "<div><a onClick={open}>Open</a></div>",
      '<a href="#">Open</a>',
      '<Button variant="link">Open</Button>',
      '<section><Button variant={"link"}>Open</Button></section>',
      '<SimpleFields>{ready && <Button variant="link">Open</Button>}</SimpleFields>',
      '<SettingsSection><div><Button variant="link">Open</Button></div></SettingsSection>',
    ].map((code) => ({ code, errors: [{ messageId: "link" }] })),
  ],
});
