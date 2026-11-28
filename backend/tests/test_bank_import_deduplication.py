from datetime import date

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import Account, Base, Transaction, User
from app.services.bank_import import import_transactions


def _db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(bind=engine)()
    user = User(
        email="dedupe@example.com",
        username="dedupe",
        full_name="Dedupe User",
        hashed_password="x",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    first = Account(
        owner_id=user.id,
        account_key="acc-first",
        name="First Account",
        type="bank",
        currency="TRY",
    )
    second = Account(
        owner_id=user.id,
        account_key="acc-second",
        name="Second Account",
        type="credit",
        currency="TRY",
    )
    db.add_all([first, second])
    db.commit()
    return db, user, first, second


def _row(account_key, description="MARKET"):
    return {
        "date": "2026-04-01",
        "amount": 100,
        "type": "expense",
        "currency": "TRY",
        "description": description,
        "payment_method": account_key,
    }


def test_import_deduplicates_by_transaction_identity_not_statement_period():
    db, user, first, second = _db()
    try:
        db.add(Transaction(
            owner_id=user.id,
            type="expense",
            amount=100,
            currency="TRY",
            description="MARKET",
            date=date(2026, 4, 1),
            payment_method=first.account_key,
        ))
        db.commit()

        result = import_transactions(db, user.id, [
            _row(first.account_key),
            _row(first.account_key, "CAFE"),
            _row(second.account_key),
        ])

        assert result["imported"] == 2
        assert result["skipped"] == 1
        assert result["imported_indices"] == [1, 2]
        assert result["skipped_indices"] == [0]
        assert db.query(Transaction).count() == 3
    finally:
        db.close()


def test_import_duplicate_counts_preserve_repeated_real_transactions():
    db, user, first, _ = _db()
    try:
        db.add(Transaction(
            owner_id=user.id,
            type="expense",
            amount=100,
            currency="TRY",
            description="MARKET",
            date=date(2026, 4, 1),
            payment_method=str(first.id),
        ))
        db.commit()

        result = import_transactions(
            db, user.id,
            [_row(first.account_key), _row(first.account_key)],
        )

        assert result["imported"] == 1
        assert result["skipped"] == 1
        assert result["imported_indices"] == [1]
        assert db.query(Transaction).count() == 2
    finally:
        db.close()


# -- Open provisions ("Açık Provizyon"): imported as pending, settled by the next file ---------

def _prov(day, description, amount=300, **extra):
    row = _row("acc-second", description)
    row.update({"date": day, "amount": amount, "provision": True}, **extra)
    return row


def _posted(day, description, amount=300):
    row = _row("acc-second", description)
    row.update({"date": day, "amount": amount})
    return row


def _flags(db):
    return {t.description: bool(t.is_provision) for t in db.query(Transaction).all()}


def test_provision_is_imported_pending_and_confirmed_when_the_same_line_posts():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_prov("2026-11-25", "AMAZON")])
        assert _flags(db) == {"AMAZON": True}

        out = import_transactions(db, user.id, [_posted("2026-11-25", "AMAZON"), _posted("2026-11-27", "OTHER", 5)])

        assert _flags(db) == {"AMAZON": False, "OTHER": False}  # confirmed in place, no duplicate
        assert out["confirmed_provisions"] == 1 and out["removed_provisions"] == []
    finally:
        db.close()


def test_provision_that_is_no_longer_listed_in_a_newer_file_is_removed():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_prov("2026-11-25", "HOTEL HOLD", 900)])

        out = import_transactions(db, user.id, [_posted("2026-11-27", "OTHER", 5)])

        assert _flags(db) == {"OTHER": False}
        assert [r["description"] for r in out["removed_provisions"]] == ["HOTEL HOLD"]
    finally:
        db.close()


def test_provision_that_posted_under_a_different_date_leaves_no_duplicate():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_prov("2026-11-25", "AMAZON")])

        import_transactions(db, user.id, [_posted("2026-11-26", "AMAZON")])

        assert [(t.date.isoformat(), bool(t.is_provision)) for t in db.query(Transaction).all()] == [("2026-11-26", False)]
    finally:
        db.close()


def test_provision_is_kept_when_still_listed_or_when_the_file_is_older():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_prov("2026-11-25", "AMAZON")])

        import_transactions(db, user.id, [_prov("2026-11-25", "AMAZON")])          # same dump again
        import_transactions(db, user.id, [_posted("2026-11-20", "OLDER FILE", 5)])  # ends before the provision

        assert _flags(db) == {"AMAZON": True, "OLDER FILE": False}
    finally:
        db.close()


# -- Card lines print differently on a Dönemiçi dump and on the billed ekstre ---------------

def _card_row(account_key, description, amount=19348, day="2026-09-03"):
    row = _row(account_key, description)
    row.update({"date": day, "amount": amount})
    return row


def test_card_dump_row_and_ekstre_row_with_different_text_are_the_same_purchase():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_card_row("acc-second", "MAPFRE İSTANBUL")], source_filename="dump.pdf")

        out = import_transactions(db, user.id, [
            _card_row("acc-second", "MAPFRE"),
            _card_row("acc-second", "BAUHAUS İNŞAAT MALZEMELER", 1290),
        ], source_filename="ekstre.pdf")

        assert out["skipped"] == 1 and out["imported"] == 1
        assert sorted(t.description for t in db.query(Transaction).all()) == ["BAUHAUS İNŞAAT MALZEMELER", "MAPFRE İSTANBUL"]
    finally:
        db.close()


def test_mobil_prefix_and_trailing_city_do_not_defeat_card_dedup_but_repeats_are_kept():
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_card_row("acc-second", "MOBİL:CAFFE NERO SELAMİÇE İSTANBUL", 1010)])

        # one existing occurrence consumes one incoming; a second identical purchase is real
        out = import_transactions(db, user.id, [
            _card_row("acc-second", "CAFFE NERO SELAMİÇEŞME", 1010),
            _card_row("acc-second", "CAFFE NERO SELAMİÇEŞME", 1010),
        ])

        assert out["skipped"] == 1 and out["imported"] == 1
    finally:
        db.close()


def test_bank_transfers_keep_exact_description_matching():
    """Bank lines share long prefixes (`CEP ŞUBE-HVL-…`): loosening them would drop real transfers."""
    db, user, first, second = _db()
    try:
        import_transactions(db, user.id, [_card_row("acc-first", "CEP ŞUBE-HVL-ALİ VELİ", 500)])

        out = import_transactions(db, user.id, [_card_row("acc-first", "CEP ŞUBE-HVL-AYŞE FATMA", 500)])

        assert out["imported"] == 1 and out["skipped"] == 0
    finally:
        db.close()
