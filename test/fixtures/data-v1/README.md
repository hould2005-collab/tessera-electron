A profile's data folder as data version 1 writes it (docs/ISOLATION.md): what a build at a
later version has to import. test/core/versions.test.ts reads it through every import step up
to the build's version. Never changed once a release has written this form; a new form gets a
sample of its own, `data-v<D>`.
