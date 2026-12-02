"""Send the latest stored channel snapshot in the current daily-mail format.

Does not crawl, invoke a model, or alter the recurring task. Use --dry-run to
print the email without sending. SMTP configuration is read from the platform.
"""
import argparse
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.models.db import get_connection
from app.services import notify_service as notify
from app.services.qq_daily_service import build_daily_body, run_reviews


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--channel', default='CWNUpindao')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    with get_connection() as conn:
        run = conn.execute(
            "SELECT id,channel,created_at FROM qq_channel_runs "
            "WHERE channel=? AND status='finished' ORDER BY id DESC LIMIT 1",
            (args.channel,),
        ).fetchone()
        if not run:
            parser.error('No completed channel snapshot is available')
        posts = [dict(row) for row in conn.execute(
            "SELECT post_id AS id,content,url FROM qq_channel_items "
            "WHERE run_id=? AND kind='post' ORDER BY heat DESC,sort_time DESC", (run['id'],))]
    reviews = run_reviews(run['id'])
    body = build_daily_body(run['created_at'][:16], run['channel'], posts, reviews)
    subject = '[频道日报·新格式预览] ' + run['channel'] + ' ' + run['created_at'][:10]
    print(subject)
    print(body)
    if args.dry_run:
        return 0
    recipients = notify._to_list(notify._get_config('qq_to', notify.config.QQ_TO))
    sender = notify._get_config('qq_smtp_user', notify.config.QQ_SMTP_USER)
    if notify.qq_available().get('mode') != 'smtp' or recipients != [sender]:
        parser.error('Preview requires a single configured QQ SMTP recipient matching the sender')
    result = notify.send_qq(subject, body, to=recipients[0])
    if result.get('ok'):
        print('Preview email accepted by the QQ SMTP service.')
        return 0
    print(result.get('reason', 'Preview email failed.'), file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
