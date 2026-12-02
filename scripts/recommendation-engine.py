"""CPU implicit-feedback two-tower recommender. One bounded JSON request per process."""
import base64
import json
import math
import sys
from collections import Counter, defaultdict

import torch
from torch import nn
from safetensors.torch import load, save

DIM = 24
TOP = 30
torch.set_num_threads(1)


class TwoTower(nn.Module):
    def __init__(self, users, items):
        super().__init__()
        self.user = self.tower(users)
        self.item = self.tower(items)

    @staticmethod
    def tower(size):
        return nn.Sequential(nn.Embedding(size, DIM), nn.Linear(DIM, DIM), nn.ReLU(), nn.Linear(DIM, DIM))


def train_model(rows):
    users = sorted({r["userId"] for r in rows})
    items = sorted({r["itemId"] for r in rows})
    if len(items) < 2:
        raise ValueError("Training needs interactions with at least two distinct items before the validation cutoff.")
    torch.manual_seed(803)
    model = TwoTower(len(users), len(items))
    uid = {u: i for i, u in enumerate(users)}
    iid = {v: i for i, v in enumerate(items)}
    u = torch.tensor([uid[r["userId"]] for r in rows])
    p = torch.tensor([iid[r["itemId"]] for r in rows])
    optimizer = torch.optim.Adam(model.parameters(), lr=0.006)
    model.train()
    for _ in range(10):
        for batch in torch.randperm(len(rows)).split(512):
            pos = p[batch]
            # Sample a contrasting item for each observed positive (BPR pairwise loss).
            neg = (pos + torch.randint(1, len(items), pos.shape)) % len(items)
            logits = (model.user(u[batch]) * (model.item(pos) - model.item(neg))).sum(dim=1)
            loss = nn.functional.softplus(-logits).mean()
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
    return model.eval(), users, items


@torch.inference_mode()
def rank(model, users, items, requested, eligible, excluded=None):
    known = {u: i for i, u in enumerate(users)}
    allowed = set(eligible)
    candidates = [(i, v) for i, v in enumerate(items) if v in allowed]
    result = {}
    if not candidates:
        return result
    embeddings = model.item(torch.tensor([i for i, _ in candidates]))
    candidate_ids = [v for _, v in candidates]
    item_index = {v: i for i, v in enumerate(candidate_ids)}
    targets = [u for u in requested if u in known]
    for offset in range(0, len(targets), 128):
        batch = targets[offset:offset + 128]
        scores = model.user(torch.tensor([known[u] for u in batch])) @ embeddings.T
        for row, user in enumerate(batch):
            banned = {item_index[v] for v in (excluded or {}).get(user, []) if v in item_index}
            if banned:
                scores[row, list(banned)] = -torch.inf
            k = min(TOP, len(candidates) - len(banned))
            indices = torch.topk(scores[row], k).indices.tolist()
            result[user] = [candidate_ids[i] for i in indices]
    return result


def evaluate(rows, held, eligible, exclude_prior, prior_to_window):
    model, users, items = train_model(rows)
    truth = defaultdict(set)
    seen = defaultdict(set, {user: set(items) for user, items in prior_to_window.items()})
    for row in rows:
        seen[row["userId"]].add(row["itemId"])
    for row in held:
        if not exclude_prior or row["itemId"] not in seen[row["userId"]]:
            truth[row["userId"]].add(row["itemId"])
    if not truth:
        raise ValueError("No eligible held-out subsequent interactions remain for validation.")
    ranks = rank(model, users, items, list(truth), eligible, seen if exclude_prior else None)
    counts = Counter(r["itemId"] for r in rows)
    popular = sorted(counts, key=lambda item: (-counts[item], item))
    coverage, recall, ndcg, fallback_users = set(), 0.0, 0.0, 0
    k = min(10, len(eligible))
    for user, actual in truth.items():
        own = ranks.get(user, [])[:k]
        fill = [v for v in popular if v not in own and (not exclude_prior or v not in seen[user])][:k-len(own)]
        pred = own + fill
        fallback_users += bool(fill)
        coverage.update(pred)
        recall += len(actual.intersection(pred)) / len(actual)
        ideal = sum(1 / math.log2(i + 2) for i in range(min(k, len(actual))))
        ndcg += sum(1 / math.log2(i + 2) for i, v in enumerate(pred) if v in actual) / ideal
    return {"k": k, "recallAtK": recall/len(truth), "ndcgAtK": ndcg/len(truth),
            "coverage": len(coverage)/len(eligible), "popularFallbackRate": fallback_users/len(truth),
            "validationUsers": len(truth), "trainingInteractions": len(rows), "validationInteractions": len(held),
            "trainThrough": rows[-1]["at"], "validationFrom": held[0]["at"]}


def process(data):
    if data["action"] == "health":
        return {"available": True, "engine": f"PyTorch {torch.__version__} CPU", "format": "safetensors"}
    if data["action"] == "score":
        artifact = data["artifact"]
        if artifact["format"] != "two_tower_safetensors_v1" or artifact["dimension"] != DIM:
            raise ValueError("Incompatible recommendation artifact.")
        users, items = artifact["users"], artifact["items"]
        model = TwoTower(len(users), len(items))
        model.load_state_dict(load(base64.b64decode(artifact["weights"], validate=True)))
        model.eval()
        return {"ranks": rank(model, users, items, data["users"], data["items"], data.get("excluded"))}
    if data["action"] != "train":
        raise ValueError("Unknown engine action.")
    rows = sorted(data["events"], key=lambda r: r["at"])
    if not rows or rows[0]["at"] == rows[-1]["at"]:
        raise ValueError("Training requires earlier interactions and a separate later validation period.")
    split_time = rows[min(len(rows)-1, int(len(rows)*0.8))]["at"]
    if split_time == rows[0]["at"]:
        split_time = next(r["at"] for r in rows if r["at"] > rows[0]["at"])
    split = next(i for i, r in enumerate(rows) if r["at"] >= split_time)
    metrics = evaluate(rows[:split], rows[split:], data["items"], data.get("excludePrior", False), data.get("priorToWindow", {}))
    model, users, items = train_model(rows)
    artifact = {"format": "two_tower_safetensors_v1", "dimension": DIM, "users": users, "items": items,
                "weights": base64.b64encode(save(model.state_dict())).decode("ascii")}
    return {"artifact": artifact, "metrics": metrics, "ranks": rank(model, users, items, data["users"], data["items"], data.get("excluded"))}


if __name__ == "__main__":
    try:
        json.dump(process(json.load(sys.stdin)), sys.stdout, allow_nan=False)
    except Exception as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        sys.exit(1)
