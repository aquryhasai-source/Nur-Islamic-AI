import csv
import sys

# Usage: python generate_load_sql.py <csv_path> <out_sql_path>

def sql_str(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def main() -> int:
    csv_path = sys.argv[1]
    out_path = sys.argv[2]

    rows = []
    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for r in reader:
            ref = r["reference"].strip()
            txt = r["text"].strip()
            if not ref or not txt:
                raise ValueError(f"Empty field in row: {r}")
            rows.append((txt, ref))

    values_sql = ",\n  ".join(f"({sql_str(txt)}, {sql_str(ref)}, true)" for txt, ref in rows)

    sql = f"""-- Generated from {csv_path} ({len(rows)} curated Sahih al-Bukhari hadiths).
begin;

-- Retire existing rows without breaking foreign keys on social_posts_sent / daily_hadith_picks.
update public.daily_hadiths set active = false where active = true;

-- Remove unreferenced retired rows so the table stays clean.
delete from public.daily_hadiths d
where d.active = false
  and not exists (select 1 from public.social_posts_sent s where s.hadith_id = d.id)
  and not exists (select 1 from public.daily_hadith_picks p where p.hadith_id = d.id)
  and not exists (select 1 from public.daily_reels r where r.hadith_id = d.id);

-- Insert approved Sahih al-Bukhari pool.
insert into public.daily_hadiths (hadith_text, reference, active)
values
  {values_sql};

commit;
"""
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(sql)
    print(f"Wrote {out_path} with {len(rows)} rows.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
