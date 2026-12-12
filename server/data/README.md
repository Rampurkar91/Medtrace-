# Data provenance

The source repository contained **no datasets, database, migrations, or reference files**. The CSV files in this directory are deliberately small, clearly named **demonstration subsets**. They exist so the prototype can be evaluated offline with deterministic behaviour.

- `medicines-demo.csv` — a small educational brand/ingredient mapping subset. It is **not** a 707-medicine clinical catalogue. Links point to reference portals/search pages, not to a verified product label.
- `ddinter-demo.csv` — a small local reference subset used to demonstrate Tier 2 provenance. It is **not** the full DDInter 2.0 dataset and is never labelled as a clinically approved MedTrace rule.
- SQLite database files and uploaded prescriptions are generated at runtime and ignored by Git.

To use a full, licensed dataset, supply your own CSV and run the import scripts documented in the root README. Keep the original licence and attribution with the dataset.
