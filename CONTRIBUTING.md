# Contributing to Morphable

Thank you for looking. This document explains what contribution to Morphable involves, what the project asks of contributors, and why.

## Contributions are not open yet

**Morphable is not accepting external contributions until version 26.3.** Issues and discussion are welcome now; pull requests will not be reviewed or merged before that release.

This is not a formality. Accepting a patch before the contribution agreement below is operating would leave the project unable to license its own code, which is a problem that gets harder to fix the longer it goes unnoticed. The delay is there so that the first accepted contribution is one the project can actually use.

If you want to be told when contributions open, watch the repository for releases.

## Before you write code

**Open an issue first.** For anything larger than a typo, describe what you intend to change and wait for a reply. A rejected pull request is a waste of your evening, and most rejections are avoidable with a five-line issue beforehand. This applies with particular force to changes in the animation engine, the project file format, and the native layer, where a change that looks local often is not.

**Read the architecture before changing it.** The domain layer is deliberately independent of the rendering layer, and scene state is a pure function of project data and a timestamp. Both properties are load-bearing: preview, scrubbing and export are the same operation, and they stay the same operation only because nothing in the engine reads the previous frame. A change that breaks that will pass review by eye and fail in export.

## The contributor licence agreement

Before a contribution can be merged, you must accept one of the following. Both are published as drafts and take effect at release 26.3.

- **[ICLA.md](ICLA.md)**, if you are contributing on your own account.
- **[CCLA.md](CCLA.md)**, if you are contributing on behalf of an employer or other organisation.

You accept once, and it covers your later contributions. If you wrote the contribution as part of your employment, your employer needs to accept the corporate version, because in most jurisdictions your employer, not you, owns that copyright.

**Why the project asks for this.** Morphable's community edition is under the GNU General Public License version 3. A paid edition is sold under a separate commercial licence, and each release's paid features migrate into the community edition over time. Offering the same code under two licences requires one party to hold the necessary rights to all of it. A single contributed patch held under someone else's copyright, with no grant, would make the commercial edition unlicensable and stop the funding that pays for the work.

**What you get in return.** The agreement is the Free Software Foundation Europe's Fiduciary Licence Agreement, version 2.0, chosen over a plain copyright assignment because it is not one-way. It binds the project to keep a version of the software available under a licence that is both Free Software and Open Source, permanently; if a proprietary edition ships, a free one must ship too. That obligation is enforceable by you: the agreement gives you the right to terminate it if the project fails to meet it. You keep your own copyright, receive back the same broad rights over your own contribution, keep your moral rights, and may add your name to the headers of files you contribute to.

If you are not willing to accept those terms, that is a legitimate position. You can still fork the project under the GPL, which is a right the licence guarantees you and which this agreement does nothing to reduce.

## What contributions are wanted

Bug fixes, test coverage, platform support, accessibility work, documentation, and translations are all welcome. So are performance improvements, provided they come with a measurement rather than an intuition.

Two areas need help more than the rest. Cross-platform testing is thin on macOS and Linux compared with Windows, and the export path's dependence on the platform encoder makes that a real gap rather than a formal one. And well over half the codebase is interface, none of it under automated test.

Feature proposals are welcome as issues. Be aware that scope is deliberately bounded: three-dimensional work, collaborative editing, and procedural or node-based animation are excluded by design, not by omission, and a proposal to add them is unlikely to be accepted regardless of quality.

## Code

Match the surrounding code. The project has consistent conventions for naming, comment density and structure, and a patch that reads differently from its neighbours costs the next reader time.

Before opening a pull request:

```bash
npx tsc --noEmit          # must be clean
npx vitest run            # must pass
cd src-tauri && cargo test
```

Tests are expected for anything in the domain layer, the command layer, or the native layer. A bug fix should come with a test that fails without it.

## Generated code

There is no prohibition on using AI tools. There is a requirement that follows from the agreement above: **you must own the copyright in what you submit, and you must understand it well enough to explain and maintain it.**

Those two conditions do most of the work. A patch you cannot explain in review will not be merged, whatever produced it. And code whose provenance you cannot vouch for is code whose rights you cannot grant, which makes it useless to the project regardless of whether it works.

## Reporting security problems

Do not open a public issue for a security vulnerability. Contact the maintainer directly at security@morphable.video and allow reasonable time for a fix before disclosure.

## Conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Workflow

1. Fork the repository and branch from `main`.
2. Make the change, with tests.
3. Verify the three commands above pass.
4. Open a pull request describing what changed and why. Link the issue.
5. Accept the ICLA or CCLA if you have not already. If you experience any technical issues with the automated signature registry, contact oss@morphable.video.

Review may be slow. The project has one maintainer.
