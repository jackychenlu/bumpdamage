using System.Collections.Generic;
using UnityEngine;

public class Pigeon : MonoBehaviour
{
    static readonly Dictionary<int, Pigeon> Flock = new Dictionary<int, Pigeon>();

    Rigidbody body;

    void Awake()
    {
        body = GetComponent<Rigidbody>();
        Flock[GetInstanceID()] = this;
    }

    void FixedUpdate()
    {
        body.drag = 0.4f;
#if UNITY_2023_1_OR_NEWER
        var loft = FindAnyObjectByType<Loft>();
#else
        var loft = FindObjectOfType<Loft>();
#endif
        if (loft != null) body.velocity = loft.transform.position - transform.position;
    }
}

public class Loft : MonoBehaviour { }
