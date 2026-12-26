using TheInfiniteSeaworld.Core;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Basic movement for the first Unity vertical slice.</summary>
    public sealed class PlayerController : MonoBehaviour
    {
        [SerializeField] private float moveSpeed = 22f;
        [SerializeField] private Transform cameraTransform;

        public void SetCamera(Transform camera) => cameraTransform = camera;

        private void Update()
        {
            float forwardInput = Input.GetAxis("Vertical");
            float rightInput = Input.GetAxis("Horizontal");
            float verticalInput = 0f;
            if (Input.GetKey(KeyCode.Space)) verticalInput += 1f;
            if (Input.GetKey(KeyCode.C)) verticalInput -= 1f;

            Vector3 forward = Vector3.ProjectOnPlane(transform.forward, Vector3.up).normalized;
            Vector3 right = Vector3.ProjectOnPlane(transform.right, Vector3.up).normalized;
            Vector3 movement = forward * forwardInput + right * rightInput;
            movement.y = verticalInput;
            if (movement.sqrMagnitude > 1f) movement.Normalize();

            float speed = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift) ? 38f : moveSpeed;
            transform.position += movement * speed * Time.deltaTime;

            float floor = TerrainSampler.SampleHeight(transform.position.x, transform.position.z, worldSeed);
            transform.position.y = Mathf.Max(transform.position.y, floor + 1.4f);
            transform.position.y = Mathf.Clamp(
                transform.position.y,
                -WorldConstants.MaxDepth - 1.4f,
                WorldConstants.MaxElevation + 1.4f);

            if (cameraTransform != null)
            {
                cameraTransform.position = transform.position + Vector3.up * 2f;
                cameraTransform.rotation = transform.rotation * Quaternion.Euler(12f, 0f, 0f);
            }
        }
    }
}
