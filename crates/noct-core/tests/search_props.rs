//! Property tests for local search (tear-pbt, runs under `cargo test`).
//!
//! Two rules that should hold for any user-typed query:
//! 1. Search never fails — whatever the user types, the store answers with hits or nothing.
//! 2. `subject:` returns only messages whose subject actually contains the term.

use noct_core::Store;
use tear_pbt::prelude::*;

#[tear_pbt::test]
fn search_never_errors_on_arbitrary_input() {
    property(gens::string().max_len(24), |cx, query| {
        cx.collect(if query.trim().is_empty() { "blank" } else { "non-blank" });
        let store = Store::open_in_memory().unwrap();
        let result = store.search(&query, 20);
        prop_assert!(result.is_ok(), "search({query:?}) failed: {result:?}");
    })
    .check();
}

fn subject_term() -> Gen<String> {
    gens::vec(
        gens::constant_from([
            "a", "ж", "Ж", "1", ".", "-", "@", "\"", "*", "%", "_",
        ]),
        1..=6,
    )
    .map(|chars| chars.into_iter().collect::<String>())
}

#[tear_pbt::test]
fn subject_filter_only_returns_matching_subjects() {
    let store = Store::open_in_memory().unwrap();
    property(subject_term(), |cx, term| {
        cx.collect(if term.contains('%') { "percent" } else { "plain" });
        let query = format!("subject:{term}");
        let hits = store.search(&query, 50).unwrap();
        let needle = term.to_lowercase();
        for hit in &hits {
            prop_assert!(
                hit.subject.to_lowercase().contains(&needle),
                "search({query:?}) returned subject {:?}",
                hit.subject
            );
        }
    })
    .check();
}
