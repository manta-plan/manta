# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from shards import assign


def test_the_longest_files_go_first_each_to_the_shard_with_the_least_time() -> None:
    durations = {"a.py": 100.0, "b.py": 60.0, "c.py": 50.0, "d.py": 10.0}

    shards = assign(list(durations), durations, 2)

    assert shards == [["a.py", "d.py"], ["b.py", "c.py"]]


def test_a_file_the_record_does_not_know_counts_as_the_average() -> None:
    durations = {"a.py": 30.0, "b.py": 10.0}

    shards = assign(["a.py", "b.py", "new.py"], durations, 2)

    assert shards == [["a.py"], ["new.py", "b.py"]], "new.py counts as 20 s, more than b.py"


def test_every_file_is_in_exactly_one_shard_whatever_the_order() -> None:
    modules = [f"test_{index}.py" for index in range(7)]

    shards = assign(list(reversed(modules)), {}, 3)

    assert sorted(module for shard in shards for module in shard) == modules
    assert shards == assign(modules, {}, 3), "the shards do not depend on the order given"
