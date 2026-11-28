from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import get_db
from app.models import Account, Base, CreditPayment, Transaction, User
from app.routers import credit_payments, transactions
from app.routers.credit_payments import _relink_spendings
from app.services.auth import get_current_user


@pytest.fixture()
def api():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Session = sessionmaker(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = Session()
    user1 = User(email="cp1@example.com", username="cp1", full_name="CP One", hashed_password="x")
    user2 = User(email="cp2@example.com", username="cp2", full_name="CP Two", hashed_password="x")
    db.add_all([user1, user2])
    db.commit()
    db.refresh(user1)
    db.refresh(user2)
    current = {"user": user1}

    app = FastAPI()
    app.include_router(credit_payments.router)
    app.include_router(transactions.router)

    def override_db():
        try:
            yield db
        finally:
            pass

    def override_user():
        return current["user"]

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    client = TestClient(app)
    try:
        yield client, db, current, user1, user2
    finally:
        db.close()


def _card(owner_id, key):
    return Account(
        owner_id=owner_id,
        account_key=key,
        name="Bonus",
        type="credit",
        currency="TRY",
    )


def _payment(owner_id, account):
    return CreditPayment(
        owner_id=owner_id,
        account_id=account.id,
        account_key=account.account_key,
        name="2026.07 - Bonus",
        period_year=2026,
        period_month=7,
        period_from=date(2026, 7, 1),
        period_to=date(2026, 7, 26),
        cutover_date=date(2026, 7, 26),
        payment_date=date(2026, 8, 5),
        total_amount=1000,
        minimum_amount=100,
        currency="TRY",
    )


def _tx(owner_id, cp_id, desc):
    return Transaction(
        owner_id=owner_id,
        type="expense",
        amount=125,
        currency="TRY",
        amount_try=125,
        amount_usd=0,
        description=desc,
        date=date(2026, 7, 10),
        payment_method="acc-card",
        category_key="shopping",
        credit_payment_id=cp_id,
    )


def test_delete_credit_payment_deletes_linked_spendings(api):
    client, db, current, user1, user2 = api
    card1 = _card(user1.id, "acc-card")
    card2 = _card(user2.id, "acc-other")
    db.add_all([card1, card2])
    db.commit()
    db.refresh(card1)
    db.refresh(card2)

    cp1 = _payment(user1.id, card1)
    cp2 = _payment(user2.id, card2)
    db.add_all([cp1, cp2])
    db.commit()
    db.refresh(cp1)
    db.refresh(cp2)

    linked = _tx(user1.id, cp1.id, "linked row")
    unrelated_owner = _tx(user2.id, cp1.id, "other owner row")
    unrelated_payment = _tx(user1.id, cp2.id, "other statement row")
    db.add_all([linked, unrelated_owner, unrelated_payment])
    db.commit()
    linked_id = linked.id
    unrelated_owner_id = unrelated_owner.id
    unrelated_payment_id = unrelated_payment.id

    response = client.delete(f"/api/credit-payments/{cp1.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["deleted_spendings"] == 1
    assert body["unlinked_settlements"] == 0
    assert db.query(CreditPayment).filter(CreditPayment.id == cp1.id).first() is None
    assert db.query(Transaction).filter(Transaction.id == linked_id).first() is None
    assert db.query(Transaction).filter(Transaction.id == unrelated_owner_id).first() is not None
    assert db.query(Transaction).filter(Transaction.id == unrelated_payment_id).first() is not None


def test_delete_credit_payment_is_owner_scoped(api):
    client, db, current, user1, user2 = api
    card = _card(user2.id, "acc-other")
    db.add(card)
    db.commit()
    db.refresh(card)
    cp = _payment(user2.id, card)
    db.add(cp)
    db.commit()
    db.refresh(cp)
    tx = _tx(user2.id, cp.id, "other owner statement row")
    db.add(tx)
    db.commit()
    tx_id = tx.id

    current["user"] = user1
    response = client.delete(f"/api/credit-payments/{cp.id}")

    assert response.status_code == 404
    assert db.query(CreditPayment).filter(CreditPayment.id == cp.id).first() is not None
    assert db.query(Transaction).filter(Transaction.id == tx_id).first() is not None


def test_spending_list_filters_by_credit_payment_and_owner(api):
    client, db, current, user1, user2 = api
    card1 = _card(user1.id, "acc-card")
    card2 = _card(user2.id, "acc-other")
    db.add_all([card1, card2])
    db.commit()
    cp1 = _payment(user1.id, card1)
    cp2 = _payment(user2.id, card2)
    db.add_all([cp1, cp2])
    db.commit()
    db.refresh(cp1)

    db.add_all([
        _tx(user1.id, cp1.id, "linked row"),
        _tx(user1.id, cp2.id, "different statement"),
        _tx(user2.id, cp1.id, "different owner"),
    ])
    db.commit()

    response = client.get(
        "/api/transactions/",
        params={"credit_payment_id": cp1.id, "limit": 200},
    )

    assert response.status_code == 200
    assert [row["description"] for row in response.json()] == ["linked row"]


def test_credit_payment_overlap_check_is_date_range_based(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    db.add(card)
    db.commit()
    db.refresh(card)

    existing = _payment(user1.id, card)
    db.add(existing)
    db.commit()
    db.refresh(existing)

    response = client.get(
        "/api/credit-payments/check-overlap",
        params={
            "account_id": card.id,
            "period_from": "2026-07-20",
            "period_to": "2026-08-05",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 1
    assert body["matches"][0]["id"] == existing.id
    assert body["matches"][0]["name"] == "2026.07 - Bonus"
    assert body["matches"][0]["period_from"] == "2026-07-01"
    assert body["matches"][0]["period_to"] == "2026-07-26"


def test_credit_payment_overlap_is_scoped_and_rejects_reversed_ranges(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    other = _card(user1.id, "acc-other-card")
    db.add_all([card, other])
    db.commit()
    db.refresh(card)
    db.refresh(other)
    db.add(_payment(user1.id, card))
    db.commit()

    adjacent = client.get(
        "/api/credit-payments/check-overlap",
        params={
            "account_id": card.id,
            "period_from": "2026-07-27",
            "period_to": "2026-08-26",
        },
    )
    different_card = client.get(
        "/api/credit-payments/check-overlap",
        params={
            "account_id": other.id,
            "period_from": "2026-07-01",
            "period_to": "2026-07-26",
        },
    )
    reversed_range = client.get(
        "/api/credit-payments/check-overlap",
        params={
            "account_id": card.id,
            "period_from": "2026-08-01",
            "period_to": "2026-07-01",
        },
    )

    assert adjacent.json()["count"] == 0
    assert different_card.json()["count"] == 0
    assert reversed_range.status_code == 400


def test_credit_payment_create_and_update_reject_overlapping_ranges(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    db.add(card)
    db.commit()
    db.refresh(card)
    payload = {
        "account_id": card.id,
        "period_year": 2026,
        "period_month": 7,
        "period_from": "2026-07-01",
        "period_to": "2026-07-26",
        "cutover_date": "2026-07-26",
        "payment_date": "2026-08-05",
        "total_amount": 1000,
        "minimum_amount": 100,
        "currency": "TRY",
    }
    existing = client.post("/api/credit-payments/", json=payload)
    assert existing.status_code == 201

    duplicate = client.post("/api/credit-payments/", json=payload)
    assert duplicate.status_code == 409
    assert "overlapping date range" in duplicate.json()["detail"]
    assert db.query(CreditPayment).count() == 1

    august = payload | {
        "period_month": 8,
        "period_from": "2026-07-27",
        "period_to": "2026-08-26",
        "cutover_date": "2026-08-26",
        "payment_date": "2026-09-05",
    }
    second = client.post("/api/credit-payments/", json=august)
    assert second.status_code == 201
    overlapping_update = client.patch(
        f"/api/credit-payments/{second.json()['id']}",
        json={"period_from": "2026-07-26"},
    )
    assert overlapping_update.status_code == 409


def test_import_can_archive_overlap_without_stealing_existing_spendings(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    db.add(card)
    db.commit()
    db.refresh(card)
    existing = _payment(user1.id, card)
    db.add(existing)
    db.commit()
    db.refresh(existing)
    old_tx = _tx(user1.id, existing.id, "existing row")
    new_tx = _tx(user1.id, None, "new row")
    db.add_all([old_tx, new_tx])
    db.commit()
    old_id, new_id = old_tx.id, new_tx.id
    payload = {
        "account_id": card.id,
        "period_year": 2026,
        "period_month": 7,
        "period_from": "2026-07-01",
        "period_to": "2026-07-26",
        "cutover_date": "2026-07-26",
        "payment_date": "2026-08-05",
        "total_amount": 1000,
        "minimum_amount": 100,
        "currency": "TRY",
    }

    archived = client.post(
        "/api/credit-payments/?allow_overlap=true",
        json=payload,
    )

    assert archived.status_code == 201
    db.expire_all()
    assert db.get(Transaction, old_id).credit_payment_id == existing.id
    assert db.get(Transaction, new_id).credit_payment_id == archived.json()["id"]


def _bank_account(owner_id, key="acc-bank"):
    return Account(
        owner_id=owner_id,
        account_key=key,
        name="Garanti Hesap",
        type="bank",
        currency="TRY",
    )


def _settling_tx(owner_id, cp_id, account_key, amount, desc="KREDİ KARTI BORCU"):
    """A real bank transaction that PAYS OFF a bill -- settles_credit_payment_id,
    never credit_payment_id (the opposite relationship)."""
    return Transaction(
        owner_id=owner_id,
        type="expense",
        amount=amount,
        currency="TRY",
        amount_try=amount,
        amount_usd=0,
        description=desc,
        date=date(2026, 8, 6),
        payment_method=account_key,
        category_key="credit-card-payment",
        settles_credit_payment_id=cp_id,
        settles_account_key="acc-card",
    )


# -- Group 4: settlement link protection on delete --------------------------------

def test_delete_credit_payment_unlinks_settling_transaction_without_deleting_it(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    bank = _bank_account(user1.id)
    db.add_all([card, bank])
    db.commit()
    db.refresh(card)

    cp = _payment(user1.id, card)
    db.add(cp)
    db.commit()
    db.refresh(cp)

    settling = _settling_tx(user1.id, cp.id, bank.account_key, 1000)
    db.add(settling)
    db.commit()
    settling_id = settling.id

    response = client.delete(f"/api/credit-payments/{cp.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["unlinked_settlements"] == 1

    db.expire_all()
    still_there = db.query(Transaction).filter(Transaction.id == settling_id).first()
    assert still_there is not None
    assert still_there.settles_credit_payment_id is None


def test_delete_credit_payment_with_no_settling_transactions_reports_zero(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    db.add(card)
    db.commit()
    db.refresh(card)
    cp = _payment(user1.id, card)
    db.add(cp)
    db.commit()
    db.refresh(cp)

    response = client.delete(f"/api/credit-payments/{cp.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["unlinked_settlements"] == 0
    assert db.query(CreditPayment).filter(CreditPayment.id == cp.id).first() is None


def test_relink_spendings_does_not_touch_settles_credit_payment_id(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    bank = _bank_account(user1.id)
    db.add_all([card, bank])
    db.commit()
    db.refresh(card)

    cp = _payment(user1.id, card)
    db.add(cp)
    db.commit()
    db.refresh(cp)

    # An ordinary card spending in the statement window -- _relink_spendings()
    # is expected to attach credit_payment_id to this one.
    spending = _tx(user1.id, None, "coffee")
    # A settling bank transaction that already carries settles_credit_payment_id
    # -- must survive untouched by a relink call for the same card/account.
    settling = _settling_tx(user1.id, cp.id, bank.account_key, 1000)
    db.add_all([spending, settling])
    db.commit()
    spending_id = spending.id
    settling_id = settling.id

    _relink_spendings(db, cp)

    db.expire_all()
    reloaded_spending = db.query(Transaction).filter(Transaction.id == spending_id).first()
    reloaded_settling = db.query(Transaction).filter(Transaction.id == settling_id).first()

    assert reloaded_spending.credit_payment_id == cp.id
    assert reloaded_settling.settles_credit_payment_id == cp.id
    assert reloaded_settling.credit_payment_id is None


def test_relink_spendings_claims_a_linked_virtual_cards_spending_but_not_a_strangers(api):
    """A sanal kart has no ekstre: its spending is billed on the parent card's Card Payment,
    while an unrelated card (not hung off the parent) must stay out of it."""
    client, db, current, user1, user2 = api
    parent = _card(user1.id, "acc-card")
    virtual = _card(user1.id, "acc-virtual")
    stranger = _card(user1.id, "acc-other")
    virtual.linked_key = "acc-card"
    db.add_all([parent, virtual, stranger])
    db.commit()
    db.refresh(parent)

    cp = _payment(user1.id, parent)
    db.add(cp)
    own = _tx(user1.id, None, "own")
    via_virtual = _tx(user1.id, None, "via virtual")
    via_virtual.payment_method = "acc-virtual"
    other = _tx(user1.id, None, "other card")
    other.payment_method = "acc-other"
    db.add_all([own, via_virtual, other])
    db.commit()
    db.refresh(cp)

    _relink_spendings(db, cp)

    db.expire_all()
    linked = {t.description: t.credit_payment_id for t in db.query(Transaction).all()}
    assert linked == {"own": cp.id, "via virtual": cp.id, "other card": None}


# -- Group 4: CreditPaymentOut settlement fields -----------------------------------

def test_serialize_reports_paid_state_for_fully_settling_transaction(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    bank = _bank_account(user1.id)
    db.add_all([card, bank])
    db.commit()
    db.refresh(card)

    cp = _payment(user1.id, card)  # total_amount=1000
    db.add(cp)
    db.commit()
    db.refresh(cp)

    settling = _settling_tx(user1.id, cp.id, bank.account_key, 1000)
    db.add(settling)
    db.commit()
    db.refresh(settling)

    response = client.get("/api/credit-payments/")
    assert response.status_code == 200
    row = next(r for r in response.json() if r["id"] == cp.id)
    assert row["settlement_state"] == "paid"
    assert row["paid_total"] == 1000
    assert row["settled_tx_ids"] == [settling.id]


def test_serialize_reports_partial_state_for_partially_settling_transaction(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    bank = _bank_account(user1.id)
    db.add_all([card, bank])
    db.commit()
    db.refresh(card)

    cp = _payment(user1.id, card)  # total_amount=1000, minimum_amount=100
    db.add(cp)
    db.commit()
    db.refresh(cp)

    settling = _settling_tx(user1.id, cp.id, bank.account_key, 400)
    db.add(settling)
    db.commit()
    db.refresh(settling)

    response = client.get("/api/credit-payments/")
    assert response.status_code == 200
    row = next(r for r in response.json() if r["id"] == cp.id)
    assert row["settlement_state"] == "partial"
    assert row["paid_total"] == 400
    assert row["settled_tx_ids"] == [settling.id]


def test_serialize_reports_unpaid_state_with_no_settling_transactions(api):
    client, db, current, user1, user2 = api
    card = _card(user1.id, "acc-card")
    db.add(card)
    db.commit()
    db.refresh(card)

    cp = _payment(user1.id, card)
    db.add(cp)
    db.commit()
    db.refresh(cp)

    response = client.get("/api/credit-payments/")
    assert response.status_code == 200
    row = next(r for r in response.json() if r["id"] == cp.id)
    assert row["settlement_state"] == "unpaid"
    assert row["paid_total"] == 0
    assert row["settled_tx_ids"] == []
