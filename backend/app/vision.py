"""On-device snack photo recogniser: SigLIP (google/siglip-base-patch16-224, Apache-2.0), zero-shot over
a fixed list of snack and food names. Nothing leaves the machine. See MODEL_CARD_VISION.md.

The weights are not in git (0.8 GB); `python -m ml.download_vision` fetches them. Without them the
app still runs and the scanner reads barcodes only.
"""
import hashlib
import json
from pathlib import Path

import numpy as np

WEIGHTS = Path(__file__).resolve().parents[1] / "models" / "siglip"
TEMPLATES = ["a photo of {}.", "a close-up photo of {}, a snack.", "a photo of {}, a type of food."]
# Top-1 probability below this -> "We're not sure what this is" (calibrated in ml/eval_vision.py).
UNSURE_BELOW = 0.6  # from ml/eval_vision.py: 95% right when sure on held-out Food-101 photos

# Label -> what to look up for nutrition (None: the label itself). Food-101 class names that we cover are
# spelled as in Food-101 so ml/eval_vision.py can score them directly.
SNACKS: dict[str, str | None] = {
    # fruit
    "apple": "Apple, raw", "apple slices": "Apple, raw", "banana": "bananas, raw",
    "orange": "oranges, raw, all commercial varieties", "mandarin orange": "tangerines, (mandarin oranges), raw",
    "grapes": "Grapes, raw", "strawberries": "strawberries, raw", "blueberries": "blueberries, raw",
    "raspberries": "raspberries, raw", "cherries": "cherries, sweet, raw", "pear": "pears, raw", "peach": "peaches, raw",
    "plums": "plums, raw", "kiwi fruit": "kiwifruit, green, raw", "mango": "mangos, raw", "pineapple": "pineapple, raw, all varieties",
    "watermelon": "watermelon, raw", "cantaloupe melon": "melons, cantaloupe, raw", "papaya": "papayas, raw",
    "pomegranate": "pomegranates, raw", "avocado": "avocados, raw, all commercial varieties", "fruit salad": "fruit salad, fresh",
    "raisins": "Raisins", "dates": "Dates, deglet noor", "dried apricots": "apricots, dried, sulfured, uncooked",
    "dried mango": "Mango, dried", "fruit cup": "fruit cocktail", "applesauce": "applesauce, unsweetened",
    # vegetables
    "carrot sticks": "carrots, raw", "baby carrots": "carrots, baby, raw", "celery sticks": "celery, raw",
    "cucumber slices": "cucumber, with peel, raw", "cherry tomatoes": "tomatoes, red, ripe, raw, year round average",
    "bell pepper strips": "peppers, sweet, red, raw", "broccoli florets": "broccoli, raw", "snap peas": "peas, edible-podded, raw",
    "edamame": "edamame, frozen, prepared", "corn on the cob": "Corn, fresh, cooked, no added fat", "sweet potato": "Sweet potato, baked, no added fat",
    "baked potato": "potato, baked, nfs", "veggie sticks with ranch dip": None, "side salad": "lettuce salad with assorted vegetables",
    "caesar salad": "caesar salad", "greek salad": "greek salad", "caprese salad": None,
    # nuts, seeds, legumes
    "almonds": "Almonds, unsalted", "cashews": "nuts, cashew nuts, raw", "walnuts": "nuts, walnuts, english",
    "peanuts": "peanuts, all types, dry-roasted, without salt", "pistachios": "nuts, pistachio nuts, raw",
    "mixed nuts": "nuts, mixed nuts, dry roasted, with peanuts, without salt added", "sunflower seeds": "seeds, sunflower seed kernels, dried",
    "pumpkin seeds": "Pumpkin seeds, unsalted", "trail mix": "trail mix with nuts and fruit", "roasted chickpeas": "Chickpeas, from dried, fat added",
    "peanut butter": "peanut butter, smooth style, without salt", "hummus": "hummus, plain", "falafel": "falafel",
    # dairy and eggs
    "yogurt": "Yogurt, low fat milk, plain", "greek yogurt": "yogurt, greek, plain, lowfat", "yogurt parfait": "yogurt parfait",
    "frozen yogurt": "Frozen yogurt, NFS", "cheese cubes": "cheese, cheddar", "string cheese": "cheese, mozzarella, part skim milk",
    "cottage cheese": "cheese, cottage, lowfat, 2% milkfat", "cheese plate": "cheese, nfs", "hard-boiled egg": "egg, whole, boiled or poached",
    "deviled eggs": "egg, deviled", "glass of milk": "Milk, low fat (1%)", "chocolate milk": "chocolate milk, reduced fat",
    "smoothie": "fruit smoothie, with whole fruit and dairy", "milkshake": "milk shake, chocolate",
    # grain snacks
    "granola bar": "cereal or granola bar, nfs", "protein bar": "nutrition bar or meal replacement bar, nfs",
    "granola": None, "oatmeal": "oatmeal, nfs", "bowl of cereal": "Cereal, ready-to-eat, NFS", "rice cakes": "rice cake",
    "crackers": "crackers, nfs", "cheese and crackers": None, "pretzels": "pretzels, hard, nfs", "popcorn": "popcorn, nfs",
    "toast": "bread, white, toasted", "toast with peanut butter": None, "avocado toast": None, "bagel": "bagel, nfs",
    "english muffin": "Muffin, English", "garlic bread": "garlic bread, nfs", "bruschetta": "bruschetta",
    "muffin": "muffin, nfs", "banana bread": None, "pancakes": "pancakes, plain", "waffles": "waffle, plain",
    "french toast": "french toast, plain", "croissant": "croissant", "pita bread": "bread, pita", "tortilla chips": "Tortilla chips, plain",
    # packaged / sweet snacks
    "potato chips": "potato chips, nfs", "cheese puffs": "cheese flavored corn snacks", "corn chips": "corn chips, plain",
    "chocolate bar": "Chocolate candy", "candy": "Candy, NFS", "gummy bears": "Candy, gummy", "jelly beans": "Candy, gummy",
    "lollipop": "hard candy", "marshmallows": "marshmallows", "cookies": "cookie, nfs", "chocolate chip cookies": "cookie, chocolate chip",
    "oreo cookies": "cookie, chocolate sandwich", "brownie": "Cookie, brownie, without icing", "donuts": "doughnut, nfs", "cup cakes": "Cake or cupcake, NFS",
    "chocolate cake": "Cake, chocolate, commercially prepared with chocolate frosting, in-store bakery", "carrot cake": "Cake or cupcake, carrot", "cheesecake": "Cheesecake, plain",
    "red velvet cake": "cake, red velvet", "strawberry shortcake": "strawberry shortcake", "apple pie": "Pie, apple",
    "ice cream": "Ice cream, NFS", "ice pop": "Popsicle", "pudding": "pudding, chocolate", "chocolate mousse": "Mousse",
    "macarons": "macaroon", "baklava": "baklava", "cannoli": None, "churros": "churro", "beignets": "beignet",
    "tiramisu": "tiramisu", "panna cotta": "custard", "creme brulee": "custard", "bread pudding": "Pudding, bread",
    "fruit gummies": "fruit snacks candy", "energy drink": "energy drink", "soda": "soft drink, cola", "orange juice": "orange juice, 100%, nfs",
    "coffee": "coffee, brewed", "tea": "tea, hot, leaf, black",
    # savoury dishes eaten as snacks
    "french fries": "french fries, nfs", "onion rings": "onion rings", "nachos": "Nachos, cheese only",
    "chicken wings": "Chicken wing, NS as to cooking method", "chicken nuggets": "chicken nuggets, nfs", "hot dog": "hot dog, nfs",
    "hamburger": "hamburger, nfs", "pizza": "Pizza, cheese, from restaurant or fast food, NS as to type of crust", "grilled cheese sandwich": "grilled cheese sandwich, nfs",
    "peanut butter and jelly sandwich": "peanut butter and jelly sandwich", "club sandwich": "club sandwich",
    "quesadilla": "quesadilla, nfs", "tacos": "taco, nfs", "burrito": "burrito, nfs", "guacamole": "guacamole, nfs",
    "salsa": "salsa, nfs", "spring rolls": "Egg roll, meatless", "dumplings": "dumpling, nfs", "gyoza": "dumpling, fried",
    "sushi": "sushi, nfs", "fried calamari": "Calamari, fried", "mozzarella sticks": "Mozzarella sticks, breaded, baked, or fried", "pigs in a blanket": "pigs in a blanket",
    "soft pretzel": "pretzel, soft", "poutine": "french fries with cheese and gravy", "takoyaki": "dumpling, fried",
    "omelette": "omelet or scrambled egg, nfs", "breakfast burrito": "Egg burrito", "sandwich": "Sandwich, NFS",
    # Indian snacks (no public-domain table covers them; typical-ingredient estimates in app/kitchen.py)
    "samosa": None, "pakora": None, "onion bhaji": None, "bhel puri": None, "pani puri": None, "dhokla": None,
    "idli": None, "dosa": None, "vada": None, "vada pav": None, "kachori": None, "murukku": None, "namkeen mix": None,
    "poha": None, "upma": None, "jalebi": None, "gulab jamun": None, "ladoo": None, "chole bhature": None, "pav bhaji": None,
    "aloo tikki": None, "masala chai": None, "lassi": None, "roasted makhana": None, "paneer tikka": None,
}

# Photos of things that are not food: if one of these wins, we say we couldn't see a snack.
NOT_FOOD = ["a person", "a face", "a dog", "a cat", "a car", "a house", "a room", "a computer screen", "a phone",
            "a page of text", "a receipt", "a landscape", "a plant", "a toy", "an empty plate", "a drink can", "a barcode"]
LABELS = list(SNACKS) + NOT_FOOD


class PhotoRecognizer:
    def __init__(self, weights: Path = WEIGHTS):
        import torch
        from transformers import AutoProcessor, SiglipModel

        self.torch = torch
        torch.set_num_threads(max(1, min(4, torch.get_num_threads())))
        self.model = SiglipModel.from_pretrained(weights).eval()
        self.processor = AutoProcessor.from_pretrained(weights)
        # The label embeddings take ~6 s to compute and only change with the labels or prompts: kept next to the weights.
        key = hashlib.sha256(json.dumps([TEMPLATES, LABELS]).encode()).hexdigest()[:16]
        cache = weights / f"text_embeddings_{key}.npy"
        if cache.exists():
            self.text = np.load(cache)
        else:
            self.text = self.text_embeddings(LABELS)
            try:
                np.save(cache, self.text)
            except OSError:  # read-only weights folder: compute again next time
                pass
        self.scale = float(self.model.logit_scale.exp().detach())

    def text_embeddings(self, labels: list[str]) -> np.ndarray:
        """One unit vector per label: the mean over the prompt templates."""
        with self.torch.no_grad():
            emb = []
            for t in TEMPLATES:
                inp = self.processor(text=[t.format(l) for l in labels], padding="max_length", return_tensors="pt")
                e = self.model.get_text_features(**inp).pooler_output
                emb.append(e / e.norm(dim=-1, keepdim=True))
            text = self.torch.stack(emb).mean(0)
            return (text / text.norm(dim=-1, keepdim=True)).numpy()

    @staticmethod
    def available(weights: Path = WEIGHTS) -> bool:
        return (weights / "model.safetensors").exists()

    def embed(self, images: list) -> "np.ndarray":
        with self.torch.no_grad():
            inp = self.processor(images=[im.convert("RGB") for im in images], return_tensors="pt")
            e = self.model.get_image_features(**inp).pooler_output
            return (e / e.norm(dim=-1, keepdim=True)).numpy()

    def probabilities(self, image_emb: np.ndarray, text: np.ndarray | None = None) -> np.ndarray:
        """Softmax over all labels (rows = images)."""
        logits = self.scale * image_emb @ (self.text if text is None else text).T
        logits -= logits.max(axis=1, keepdims=True)
        p = np.exp(logits)
        return p / p.sum(axis=1, keepdims=True)

    def predict(self, image, k: int = 3) -> dict:
        p = self.probabilities(self.embed([image]))[0]
        top = np.argsort(-p)[:k]
        guesses = [{"label": LABELS[i], "probability": round(float(p[i]), 3)} for i in top]
        best = guesses[0]
        return {
            "label": best["label"], "probability": best["probability"], "guesses": guesses,
            "is_food": best["label"] in SNACKS,
            "sure": best["label"] in SNACKS and best["probability"] >= UNSURE_BELOW,
        }
