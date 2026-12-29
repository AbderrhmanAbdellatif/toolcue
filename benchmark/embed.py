"""Search by meaning, with small embedding models, on the same data as the searches by words.

    pip install onnxruntime "tokenizers>=1" toolcue
    python3 benchmark/prepare.py
    python3 benchmark/embed.py [DATA_DIR]          (default: benchmark/data, about an hour)
    python3 benchmark/embed.py DATA_DIR agent      (only the searches that a model wrote, 15 minutes)

The models are downloaded once from Hugging Face, 360 MB, and run on the processor. A model
reads the server, the name, the description and the names of the parameters of a tool as one
text. "With toolcue" joins the two rankings by reciprocal rank fusion.
"""

import hashlib
import os
import re
import sys
import urllib.request

import numpy
import onnxruntime
from tokenizers import Tokenizer, Truncation

from shared import HERE, LANGUAGES, SENTENCES, in_turns, recorded, sets, written
from toolcue import Index

#: Repository, revision, files with their SHA-256, pooling, longest text, what stands before a request and a tool.
MODELS = {
    "all-MiniLM-L6-v2": (
        "Xenova/all-MiniLM-L6-v2",
        "751bff37182d3f1213fa05d7196b954e230abad9",
        ("onnx/model.onnx", "759c3cd2b7fe7e93933ad23c4c9181b7396442a2ed746ec7c1d46192c469c46e"),
        ("tokenizer.json", "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0"),
        "mean", 256, "", "",
    ),
    "bge-small-en-v1.5": (
        "Xenova/bge-small-en-v1.5",
        "ea104dacec62c0de699686887e3f920caeb4f3e3",
        ("onnx/model.onnx", "828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35"),
        ("tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"),
        "first", 512, "Represent this sentence for searching relevant passages: ", "",
    ),
    "multilingual-e5-small": (
        "Xenova/multilingual-e5-small",
        "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
        ("onnx/model_quantized.onnx", "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193"),
        ("tokenizer.json", "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39"),
        "mean", 512, "query: ", "passage: ",
    ),
}
DEPTH = 50
FUSION = 60


def fetch(repository, revision, name, digest, folder):
    path = os.path.join(folder, os.path.basename(name))
    if not os.path.exists(path):
        os.makedirs(folder, exist_ok=True)
        urllib.request.urlretrieve(f"https://huggingface.co/{repository}/resolve/{revision}/{name}", path + ".part")
        os.replace(path + ".part", path)
    with open(path, "rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != digest:
            sys.exit(f"{path} is not the file that this benchmark was made with. Delete it to download it again.")
    return path


class Model:
    def __init__(self, folder, repository, revision, model, tokenizer, pooling, longest, request, tool):
        paths = [fetch(repository, revision, *file, folder) for file in (model, tokenizer)]
        self.session = onnxruntime.InferenceSession(paths[0], providers=["CPUExecutionProvider"])
        self.inputs = {one.name for one in self.session.get_inputs()}
        self.tokenizer = Tokenizer.from_file(paths[1]).compile()
        self.truncation = Truncation(max_length=longest)
        self.pooling, self.before_request, self.before_tool = pooling, request, tool
        self.known = {}

    def embed(self, texts):
        """A vector of length 1 for each text. Those of earlier calls are kept."""
        # Always in the same order, because a model of 8 bits reads a text a little differently in other company.
        new = sorted({text for text in texts if text not in self.known}, key=lambda text: (len(text), text))
        for at in range(0, len(new), 32):
            batch = new[at:at + 32]
            read = self.tokenizer.encode_batch(batch, truncation=self.truncation, padding=None)
            tokens = [one.ids for one in read]
            ids = numpy.zeros((len(batch), max(map(len, tokens))), dtype=numpy.int64)
            mask = numpy.zeros_like(ids)
            for row, own in enumerate(tokens):
                ids[row, :len(own)], mask[row, :len(own)] = own, 1
            given = {"input_ids": ids, "attention_mask": mask, "token_type_ids": numpy.zeros_like(ids)}
            [states, *_] = self.session.run(None, {name: given[name] for name in self.inputs})
            if self.pooling == "first":
                vectors = states[:, 0]
            else:
                vectors = (states * mask[:, :, None]).sum(1) / mask.sum(1, keepdims=True)
            vectors /= numpy.linalg.norm(vectors, axis=1, keepdims=True)
            self.known.update(zip(batch, vectors))
        return numpy.array([self.known[text] for text in texts])

    def search(self, tools, names):
        vectors = self.embed([self.before_tool + text_of(tool) for tool in tools])

        def find(text):
            [request] = self.embed([self.before_request + text])
            order = numpy.argsort(-(vectors @ request), kind="stable")
            return [names[at] for at in order[:DEPTH]]

        return find


def words(name):
    return " ".join(re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+|[^\W\d_a-zA-Z]+", name))


def text_of(tool):
    parameters = ", ".join(words(name) for name in (tool["schema"] or {}).get("properties") or {})
    parts = [tool["server"] and words(tool["server"]), words(tool["name"]), tool["description"]]
    return ". ".join(filter(None, [*parts, parameters and f"Parameters: {parameters}"]))


def words_of(tools, names):
    index = Index()
    for tool, name in zip(tools, names):
        index.add({"name": name, "description": tool["description"], "inputSchema": tool["schema"]})
    return lambda text: [hit.name for hit in index.search_all(text, DEPTH)]


def fused(one, other):
    def find(text):
        scores = {}
        for found in (one(text), other(text)):
            for place, name in enumerate(found):
                scores[name] = scores.get(name, 0) + 1 / (FUSION + place)
        return sorted(scores, key=lambda name: (-scores[name], name))

    return find


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    models = {name: Model(os.path.join(kept, name), *about) for name, about in MODELS.items()}

    def methods(tools, names):
        by_words = words_of(tools, names)
        found = {}
        for name, model in models.items():
            found[name] = model.search(tools, names)
            found[f"{name} with toolcue"] = fused(in_turns(found[name]), by_words)
        return found

    recorded(folder, methods)
    written(folder, methods)
    if sys.argv[2:] != ["agent"]:
        sets(folder, methods, "Other languages", LANGUAGES)
        sets(folder, methods, "Requests as they are", SENTENCES)


if __name__ == "__main__":
    main()
