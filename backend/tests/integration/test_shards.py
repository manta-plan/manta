# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from shards import assign


def test_the_longest_files_go_first_each_to_the_shard_with_the_least_time() -> None:
    # Given four files of different durations
    durations = {"a.py": 100.0, "b.py": 60.0, "c.py": 50.0, "d.py": 10.0}

    # When they are dealt out to two shards
    shards = assign(list(durations), durations, 2)

    # Then each goes, longest first, to the shard with the least time so far
    assert shards == [["a.py", "d.py"], ["b.py", "c.py"]]


def test_a_file_the_record_does_not_know_counts_as_the_average() -> None:
    # Given a record that knows two of three files
    durations = {"a.py": 30.0, "b.py": 10.0}

    # When the three are dealt out to two shards
    shards = assign(["a.py", "b.py", "new.py"], durations, 2)

    # Then the unknown file counts as the average of the known ones
    assert shards == [["a.py"], ["new.py", "b.py"]], "new.py counts as 20 s, more than b.py"


def test_every_file_is_in_exactly_one_shard_whatever_the_order() -> None:
    # Given seven files the record does not know
    modules = [f"test_{index}.py" for index in range(7)]

    # When they are dealt out to three shards, in reverse order
    shards = assign(list(reversed(modules)), {}, 3)

    # Then each file is in one shard, and the order given changes nothing
    assert sorted(module for shard in shards for module in shard) == modules
    assert shards == assign(modules, {}, 3), "the shards do not depend on the order given"
