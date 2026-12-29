# Writing a config with `init`

`init` asks about a Drupal site and writes the config that `record` reads. It then prints the plan of `record`, and can start the recording.

```sh
npx decoupled-drupal-mock-snapshot@alpha init
```

Give it the address of the site and press return at the rest. That makes a sanitized snapshot of what a visitor reads, and needs nothing installed on the site. Answer `back` to go back one step.

It needs a terminal. In a pipeline, run `record` with the config that `init` wrote.

## Where to run it

Run `init` and `record` in the same folder. A path in the config is taken from the folder that a command runs in, and not from the place of the config. So paths are written as you type them, and a config with relative ones works in a pipeline too.

`init` writes `snapshot.config.json` there, or the file that you name after the command. It asks before it replaces one.

## Versions and modules

No visitor can read the exact version of core or the list of modules. Name the folder with the site's `composer.lock` and both are read from it. Without that folder, `init` asks for them and takes `unknown`.

The modules that it finds by looking are only the ones that show from outside. Add any module that decides who reads a node, such as Group, as `record` then leaves out unpublished nodes even when you keep other unpublished content.

## Unpublished content

A snapshot that is read as an administrator can keep [unpublished content](sanitization.md#unpublished-content). `init` has a question for it. The content is left out unless you say yes, as whoever gets the snapshot can then read every draft in it. A yes writes this:

```json
{ "sanitize": { "unpublished": "roles" } }
```

## Limiting a type

`init` lists the types of content and asks which to limit. Name types, or patterns such as `comment--*`, and say how many of the newest to read of each. It doesn't know how many the site has, as only the read tells. [Limits on a type](sanitization.md#limits-on-a-type) says what a limit does to the mock.

To leave out a type whole, add it to `skipTypes` in the config.

## Reading as an administrator

This needs an OAuth client on the site, which [`setup`](recorder.md#the-client-setup-creates) can create. When you have none yet:

1. Choose `administrator` in `init`, and leave the secret empty.
2. Run `npx decoupled-drupal-mock-snapshot@alpha setup --user=<name> --site-dir=<folder of the site>`, which reads the config. For a site on another host, use `--print` and run the script there.
3. Set the secret that it prints as `SNAPSHOT_CLIENT_SECRET` in the environment.
4. Run `npx decoupled-drupal-mock-snapshot@alpha record --plan`.

With a secret at hand, `init` tries it. It asks for one token and reads the index with it. Then it compares what the token and a visitor get of one account.

A secret or token that you type is used for that site alone. Go back and change the address or the token URL, and `init` asks for it again. One from the environment is used for any address that you give.

The config names the variable and never the value. `.env.example` lists the variables, and one that you have already keeps what it holds. The tool doesn't read a `.env` file by itself.
