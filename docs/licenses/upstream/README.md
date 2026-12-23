# Supplemental upstream license text

The Cargo distribution omits some repository-level license files. The release
packager includes the files here alongside the license files distributed with
the locked crates and npm packages.

| Files | Upstream revision |
| --- | --- |
| alloc-stdlib-LICENSE.txt | [rust-alloc-no-stdlib](https://github.com/dropbox/rust-alloc-no-stdlib/blob/ae42d22078b98549e987d2f03d12df7b984fde47/LICENSE) |
| objc2-LICENSE.md | [objc2](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md), identical at `b4167b5`, `8852b42`, `d7d2fa2` and `8d214f5` |
| rmcp-LICENSE.txt | [rust-sdk](https://github.com/modelcontextprotocol/rust-sdk/blob/519577601db3823616dbd7c4eb84ed569d8e17d4/LICENSE) |
| tauri-plugin-LICENSE-* and LICENSE.spdx | [Tauri](https://github.com/tauri-apps/tauri/tree/499df79be65ef8c0670abc0207cd9e37b55d8491) |
| unic-COPYRIGHT.md and unic-LICENSE-* | [rust-unic](https://github.com/open-i18n/rust-unic/tree/5878605364af97a3358368a6eaef02104af2e016), identical at `8a6ce83` |
| MIT-template.txt | [SPDX MIT text](https://github.com/spdx/license-list-data/blob/v3.27.0/text/MIT.txt) referenced by objc2 |
| MPL-2.0.txt | Unmodified MPL 2.0 text from the locked cssparser 0.36.0 crate for use with selectors |

The pinned Infer Runtime workspace declares MIT OR Apache-2.0 in
[Cargo.toml](https://github.com/glenzli/infer-runtime/blob/8dc48ce137428e6c11d5d50a3bf94c090be7f3b9/Cargo.toml).
The source tree of that revision has no standalone license file. The release
inventory records the declaration, exact revision, and the standard Apache-2.0
text already supplied above. These supplemental files retain upstream terms.
