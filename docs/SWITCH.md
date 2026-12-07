# Switching from 0.2 to 1.0

1.0 takes nothing over from 0.2: it has its own bundle id (`local.tessera`), its own folders on
this Mac and its own folder on each host, and reads no file, setting or session 0.2 left. So
there is no switch to carry out and none to undo. What the owner does by hand, once, before the
first 1.0 release, is in [ISOLATION.md](ISOLATION.md), "The owner's clean-up of 0.2": keep a
copy of 0.2's data, end its zellij sessions, remove its folders, and add the hosts again in
1.0.

Installing a build and going back to the one before: `scripts/build.sh --install` and
`--rollback` ([ARCHITECTURE.md](ARCHITECTURE.md), "The build"). A 1.0 build finds its
data as it left it after a rollback (ARCHITECTURE.md, "Profiles", "Data versions").
