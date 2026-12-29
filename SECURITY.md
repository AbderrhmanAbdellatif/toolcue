# Security

## Report a problem

Please report it in private: on GitHub, open the tab **Security** of this repository and choose **Report a vulnerability**. Do not open a public issue for it.

Say which version you use, what somebody can do with the problem, and how to see it. An example with made-up servers and data is best. Please send no real keys, sessions or customer data.

This is the project of one person, who answers as soon as he can. When the problem is fixed, the [changelog](CHANGELOG.md) says so and names you, if you want that.

## Versions that get fixes

Only the newest version on crates.io, PyPI and npm. While `toolcue` is below 1.0, there are no older branches with fixes.

## What counts as a problem

- A tool that the settings, a filter or a lock turn off is found, or a call of it reaches its server.
- A secret of the settings, a value of an argument or a text of a private session gets into a log, an error, a kept file or a description where the [documentation](docs/PRIVACY.md) says that it does not.
- A server can make the gateway, `wrap` or the library use memory or time without an end.
- A definition or a request makes the library stop the program, or give another result than the same definitions give elsewhere.
- Code from this repository gets into a package in another form, or something else gets into it.

What a tool does when it is called is up to its server, and which text a model believes is up to the model. [What toolcue protects and what it does not](docs/THREAT_MODEL.md) says more.

## Read more

- [Threat model](docs/THREAT_MODEL.md): who could do what, what stops it, and what nothing here stops
- [How the protection is built](docs/SECURITY_ARCHITECTURE.md), with examples for your own agent
- [Privacy](docs/PRIVACY.md): what is kept where, for how long, and how to delete it
- [Checklist for production](docs/DEPLOYMENT.md)
